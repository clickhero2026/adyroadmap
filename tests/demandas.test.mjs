// Testes da conversa de demandas pelo WhatsApp (src/lib/demandas.ts): quem pode mandar, proposta, ajuste, ok e cancelar.
// Precisa de um Postgres vazio em TEST_DATABASE_URL; o banco é recriado do zero. A IA é trocada por funções conhecidas.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { runMigrations } from "../scripts/migrate.mjs";

const url = process.env.TEST_DATABASE_URL;
const GRUPO = "120363000000000000@g.us";
let sql;
let dm; // src/lib/demandas.ts
let d; // src/lib/dados.ts

before(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL para rodar os testes");
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await admin.end();
  await runMigrations(url);
  process.env.DATABASE_URL = url;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  dm = await import("../src/lib/demandas.ts");
  d = await import("../src/lib/dados.ts");
  sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`INSERT INTO areas (id, nome, ordem) VALUES (1, 'Agenda', 1), (2, 'Geral', 2)`;
  await sql`INSERT INTO objetivos (id, nome, area_id) VALUES (1, 'Calendário de posts', 1), (2, 'Entrada', 2)`;
  await sql`UPDATE whatsapp SET grupos = ${sql.json([{ id: GRUPO, nome: "📥 Demandas ady" }, { id: "outro@g.us", nome: "Diretores" }])} WHERE id = 1`;
});

after(async () => {
  await sql?.end();
  await globalThis.__sql?.end();
});

beforeEach(async () => {
  dm.usarLeitor(dm.leitorSimples);
  await sql`DELETE FROM demandas`;
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: true, numeros: "+55 (11) 98888-7777" });
});

const msg = (texto, extra = {}) => dm.receberMensagem({ grupoId: GRUPO, texto, autor: "Rafael", numero: "5511999990000", deMim: true, ...extra });
const pendentes = async () => (await sql`SELECT count(*)::int AS n FROM demandas WHERE status = 'pendente'`)[0].n;

test("configuração: exige grupo para ligar; números viram só dígitos", async () => {
  await assert.rejects(dm.salvarConfigDemandas({ grupo_id: "", ativo: true, numeros: "" }), /grupo/);
  await assert.rejects(dm.salvarConfigDemandas({ grupo_id: "inventado@g.us", ativo: true, numeros: "" }), /grupo/);
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: true, numeros: "+55 11 98888-7777\n123\n5511988887777" });
  const c = await dm.configDemandas();
  assert.deepEqual(c.numeros, ["5511988887777"]);
  assert.equal(c.grupo_nome, "📥 Demandas ady");
});

test("ignora outro grupo, desligado, número não liberado e mensagem do próprio robô", async () => {
  assert.equal((await msg("bug no calendário", { grupoId: "outro@g.us" })).resposta, null);
  assert.equal((await msg("bug no calendário", { deMim: false, numero: "5511900000000" })).resposta, null);
  assert.equal((await msg("🤖 *Nova tarefa*")).resposta, null);
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: false, numeros: "" });
  assert.equal((await msg("bug no calendário")).resposta, null);
  assert.equal(await pendentes(), 0);
  // Número liberado pode mandar.
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: true, numeros: "5511988887777" });
  assert.match((await msg("bug no calendário", { deMim: false, numero: "5511988887777" })).resposta, /Nova tarefa/);
});

test("objetivo em aberto: robô pergunta, ok não cria até definir; com objetivo, ok cria a tarefa", async () => {
  const r = await msg("Bug: o calendário não salva post agendado no domingo");
  assert.ok(r.demandaId);
  assert.match(r.resposta, /\*o calendário não salva post agendado no domingo\*/);
  assert.match(r.resposta, /Bug · tamanho M/);
  assert.match(r.resposta, /ainda não sei/);
  assert.equal(await pendentes(), 1);
  assert.match((await msg("ok")).resposta, /em qual área ou objetivo/);
  assert.equal(await pendentes(), 1, "sem objetivo continua esperando");

  // Rafael responde a área; a IA (aqui simulada) acerta o objetivo.
  dm.usarLeitor(async (e) => ({ ...e.aberta.proposta, acao: "ajuste", objetivo_id: 2 }));
  const aj = await msg("é no geral");
  assert.equal(aj.demandaId, r.demandaId);
  assert.match(aj.resposta, /Objetivo: Entrada \(Geral\)/);

  const ok = await msg("OK!");
  assert.match(ok.resposta, /✅ Criada no quadro/);
  const [dem] = await sql`SELECT status, tarefa_id FROM demandas WHERE id = ${r.demandaId}`;
  assert.equal(dem.status, "criada");
  const t = await d.buscarTarefa(dem.tarefa_id);
  assert.equal(t.objetivo_id, 2);
  assert.equal(t.status, "a_fazer");
  assert.equal(t.peso, 2);
  assert.match(t.descricao, /\*\*Tipo:\*\* Bug/);
  const eventos = await d.listarEventos(t.id);
  assert.equal(eventos.length, 1);
  assert.match(eventos[0].texto, /Pedido recebido pelo WhatsApp/);
  assert.match(ok.resposta, new RegExp(`/app/tarefas/${t.id}`));

  // Segundo ok não cria de novo.
  assert.match((await msg("ok")).resposta, /Não tem pedido esperando/);
});

test("com IA: escolhe objetivo, ajusta pela conversa e cancela", async () => {
  const chamadas = [];
  dm.usarLeitor(async (e) => {
    chamadas.push(e);
    if (e.aberta) return { ...e.aberta.proposta, acao: "ajuste", peso: 3 };
    return { acao: "nova", titulo: "Corrigir agendamento no domingo", tipo: "bug", objetivo_id: 1, peso: 1, descricao: "Pronto quando: salva." };
  });
  const r = await msg("o calendário não salva no domingo");
  assert.match(r.resposta, /Objetivo: Calendário de posts \(Agenda\)/);
  assert.ok(chamadas[0].objetivos.some((o) => o.nome === "Calendário de posts"));
  assert.equal(chamadas[0].aberta, null);
  await dm.marcarMensagemDaDemanda(r.demandaId, "MSG1");

  const a = await msg("na verdade é grande");
  assert.equal(a.demandaId, r.demandaId, "ajuste mexe no mesmo pedido");
  assert.match(a.resposta, /Tarefa ajustada/);
  assert.match(a.resposta, /tamanho G/);
  const [dem] = await sql`SELECT pedido, msg_id FROM demandas WHERE id = ${r.demandaId}`;
  assert.match(dem.pedido, /na verdade é grande/);
  assert.equal(dem.msg_id, null, "a proposta antiga deixa de valer para citação");

  assert.match((await msg("cancelar")).resposta, /Descartado/);
  assert.equal(await pendentes(), 0);
});

test("IA com resposta ruim: objetivo inexistente fica em aberto e campos faltando são preenchidos", async () => {
  dm.usarLeitor(async () => ({ acao: "nova", objetivo_id: 999, peso: 7, tipo: "x" }));
  const r = await msg("trocar a cor do botão de publicar");
  assert.match(r.resposta, /ainda não sei/);
  assert.match(r.resposta, /Ajuste · tamanho M/);
  assert.match(r.resposta, /trocar a cor do botão de publicar/);
});

test("IA fora do ar ou sem chave: avisa e não guarda nada", async () => {
  dm.usarLeitor(async () => {
    throw new Error("timeout");
  });
  const original = console.error;
  console.error = () => {};
  try {
    const r = await msg("nova função: exportar relatório em PDF");
    assert.match(r.resposta, /não respondeu/);
    assert.equal(await pendentes(), 0);
  } finally {
    console.error = original;
  }
  dm.usarLeitor(null);
  assert.match((await msg("outro pedido")).resposta, /não está configurada/);
  assert.equal(await pendentes(), 0);
});

test("dois pedidos: ok citando confirma o certo", async () => {
  // Simula a IA: "bug ..." é pedido novo (no objetivo 1); o resto é ajuste do pedido em aberto.
  dm.usarLeitor(async (e) =>
    e.texto.startsWith("bug") ? { ...(await dm.leitorSimples({ ...e, aberta: null })), objetivo_id: 1 } : dm.leitorSimples(e),
  );
  const a = await msg("bug A");
  await dm.marcarMensagemDaDemanda(a.demandaId, "MSG-A");
  const b = await msg("bug B"); // sem IA, mensagem nova sem citar é pedido novo
  await dm.marcarMensagemDaDemanda(b.demandaId, "MSG-B");
  assert.notEqual(a.demandaId, b.demandaId);

  const ok = await msg("ok", { citadaId: "MSG-A" });
  assert.match(ok.resposta, /bug A/);
  assert.match(ok.resposta, /Ainda tem 1 pedido esperando/);
  const [x] = await sql`SELECT status FROM demandas WHERE id = ${b.demandaId}`;
  assert.equal(x.status, "pendente");

  // Ajuste citando um pedido mexe nele, mesmo sem IA.
  const aj = await msg("é na tela de agenda", { citadaId: "MSG-B" });
  assert.equal(aj.demandaId, b.demandaId);
  assert.match(aj.resposta, /Ajuste: é na tela de agenda/);
});

test("áudio e ajuda", async () => {
  assert.match((await msg("", { midia: "audio" })).resposta, /não entendo áudio/);
  assert.match((await msg("", { midia: "outra" })).resposta, /legenda/);
  assert.equal((await msg("")).resposta, null);
  assert.match((await msg("ajuda")).resposta, /Como mandar uma demanda/);
});

test("tipo por palavras", () => {
  assert.equal(dm.tipoPorPalavras("Não funciona o login"), "bug");
  assert.equal(dm.tipoPorPalavras("mudar o texto do botão"), "ajuste");
  assert.equal(dm.tipoPorPalavras("exportar relatório"), "funcao");
});

test("OpenRouter: com a chave, manda o pedido no formato da OpenAI e lê a resposta da tool", async () => {
  const fetchOriginal = globalThis.fetch;
  let pedido;
  globalThis.fetch = async (url, init) => {
    pedido = { url, corpo: JSON.parse(init.body), auth: init.headers.authorization };
    const args = { acao: "nova", titulo: "Exportar relatório em PDF", tipo: "funcao", objetivo_id: 1, peso: 2, descricao: "Pronto quando: baixa o PDF." };
    return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: "proposta", arguments: JSON.stringify(args) } }] } }] }));
  };
  dm.usarLeitor(null);
  process.env.OPENROUTER_API_KEY = "chave-teste";
  process.env.ANTHROPIC_API_KEY = "outra";
  try {
    assert.equal(dm.iaConfigurada(), "openrouter");
    const r = await msg("quero exportar o relatório em pdf");
    assert.equal(pedido.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(pedido.auth, "Bearer chave-teste");
    assert.equal(pedido.corpo.model, "anthropic/claude-haiku-4.5");
    assert.equal(pedido.corpo.tool_choice.function.name, "proposta");
    assert.match(pedido.corpo.messages[0].content, /Calendário de posts/);
    assert.match(r.resposta, /\*Exportar relatório em PDF\*/);
    assert.match(r.resposta, /Objetivo: Calendário de posts/);
  } finally {
    globalThis.fetch = fetchOriginal;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

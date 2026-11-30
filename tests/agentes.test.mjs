// Testes do fluxo do time de agentes (src/lib/dados.ts): envio, aprovação da spec, ajuste, etapas do orquestrador e batida.
// Precisa de um Postgres vazio em TEST_DATABASE_URL; o banco é recriado do zero.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { runMigrations } from "../scripts/migrate.mjs";

const url = process.env.TEST_DATABASE_URL;
let sql;
let d; // src/lib/dados.ts

before(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL para rodar os testes");
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await admin.end();
  await runMigrations(url);
  process.env.DATABASE_URL = url;
  d = await import("../src/lib/dados.ts");
  sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`INSERT INTO areas (id, nome, ordem) VALUES (1, 'Teste', 1)`;
  await sql`INSERT INTO objetivos (id, nome, area_id) VALUES (1, 'Objetivo', 1)`;
});

after(async () => {
  await sql?.end();
  await globalThis.__sql?.end();
});

async function novaTarefa(campos = {}) {
  return d.criarTarefa({ objetivo_id: 1, titulo: "Botão das regras", descricao: "Fazer X.\nPronto quando: Y", prazo: "2030-01-10", ...campos });
}
const rejeita = (p, msg) => assert.rejects(p, (e) => e instanceof d.ErroValidacao && msg.test(e.message));

test("migration cria os 4 agentes e o estado do time", async () => {
  const nomes = (await sql`SELECT nome FROM agentes ORDER BY nome`).map((r) => r.nome);
  assert.deepEqual(nomes, ["backend", "frontend", "orquestrador", "revisor"]);
  assert.deepEqual(await d.estadoAgentes(), { pausado: false, ultimo_contato: null, erro: null });
});

test("enviar exige descrição e prazo", async () => {
  const semDescricao = await novaTarefa({ descricao: "" });
  await rejeita(d.enviarParaAgentes(semDescricao, "Rafael"), /descrição/);
  const semPrazo = await novaTarefa({ prazo: "" });
  await rejeita(d.enviarParaAgentes(semPrazo, "Rafael"), /prazo/);
});

test("fluxo completo: envio, spec, aprovação, código, PR e conclusão", async () => {
  const id = await novaTarefa();
  await d.enviarParaAgentes(id, "Rafael");
  let t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "na_fila");
  assert.equal(t.status, "a_fazer", "enviar não muda o status do roadmap");
  assert.ok((await d.filaDosAgentes()).tarefas.some((x) => x.id === id));

  await d.etapaPeloAgente(id, { etapa: "spec", agente: "orquestrador" });
  // Sem aprovação, o agente não passa para o código.
  await rejeita(d.etapaPeloAgente(id, { etapa: "codando" }), /não foi aprovada/);
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok", texto: "## Spec\n- passo 1" });
  assert.ok(!(await d.filaDosAgentes()).tarefas.some((x) => x.id === id), "esperando o Rafael sai da fila");
  await rejeita(d.etapaPeloAgente(id, { etapa: "codando" }), /esperando o Rafael/);

  await d.aprovarSpec(id, "Rafael");
  t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "aprovada");
  assert.equal(t.status, "fazendo");
  assert.ok(t.iniciada_em, "data de início preenchida");

  await d.etapaPeloAgente(id, { etapa: "codando", agente: "backend" });
  await d.etapaPeloAgente(id, { etapa: "em_revisao", agente: "revisor" });
  await rejeita(d.etapaPeloAgente(id, { etapa: "pronto_validar" }), /link do PR/);
  await d.etapaPeloAgente(id, { etapa: "pronto_validar", link: "https://github.com/x/y/pull/1", texto: "PR aberto" });
  t = await d.buscarTarefa(id);
  assert.equal(t.status, "em_validacao");
  assert.equal(t.link, "https://github.com/x/y/pull/1");

  await d.atualizarTarefa(id, { status: "concluida" });
  t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, null, "concluída sai do time");

  const tipos = (await d.listarEventos(id)).map((e) => e.tipo);
  assert.deepEqual(tipos, ["envio", "registro", "aprovacao", "registro"]);
});

test("pedir ajuste exige texto e só quando espera o Rafael; ajuste antes da aprovação volta para a spec", async () => {
  const id = await novaTarefa();
  await d.enviarParaAgentes(id, "Rafael");
  await rejeita(d.pedirAjuste(id, "Rafael", "mude X"), /não está esperando/);
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok" });
  await rejeita(d.pedirAjuste(id, "Rafael", "  "), /Escreva/);
  await d.pedirAjuste(id, "Rafael", "Troque o texto do botão");
  assert.equal((await d.buscarTarefa(id)).etapa_agente, "ajuste");
  await rejeita(d.etapaPeloAgente(id, { etapa: "codando" }), /não foi aprovada/);
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok" });
  await d.aprovarSpec(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "bloqueado", texto: "Qual cor?" });
  assert.equal((await d.buscarTarefa(id)).status, "bloqueada");
  await d.pedirAjuste(id, "Rafael", "Azul");
  const t = await d.buscarTarefa(id);
  assert.equal(t.status, "fazendo");
  await d.etapaPeloAgente(id, { etapa: "codando" }); // aprovação continua valendo
});

test("reenvio depois de tirar dos agentes pede nova aprovação", async () => {
  const id = await novaTarefa();
  await d.enviarParaAgentes(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok" });
  await d.aprovarSpec(id, "Rafael");
  await d.tirarDosAgentes(id, "Rafael");
  const t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, null);
  assert.equal(t.status, "fazendo", "tirar não mexe no status");
  await d.enviarParaAgentes(id, "Rafael");
  await rejeita(d.etapaPeloAgente(id, { etapa: "codando" }), /não foi aprovada/);
});

test("agente não grava etapas do Rafael nem mexe em tarefa fora do time", async () => {
  const id = await novaTarefa();
  await rejeita(d.etapaPeloAgente(id, { etapa: "spec" }), /não está com os agentes/);
  await d.enviarParaAgentes(id, "Rafael");
  await rejeita(d.etapaPeloAgente(id, { etapa: "aprovada" }), /Etapa inválida/);
  await rejeita(d.etapaPeloAgente(id, { etapa: "na_fila" }), /Etapa inválida/);
});

test("banco recusa etapa desconhecida", async () => {
  const id = await novaTarefa();
  await assert.rejects(sql`UPDATE tarefas SET etapa_agente = 'qualquer' WHERE id = ${id}`, /tarefas_etapa_agente_valida/);
});

test("batida registra contato, erro e cartões; pausa esvazia a fila", async () => {
  const id = await novaTarefa();
  await d.enviarParaAgentes(id, "Rafael");
  let r = await d.registrarBatida({ agentes: [{ nome: "backend", tarefa_id: id, acao: "Escrevendo testes" }], erro: "Token do GitHub recusado" });
  assert.equal(r.pausado, false);
  let e = await d.estadoAgentes();
  assert.ok(e.ultimo_contato);
  assert.equal(e.erro, "Token do GitHub recusado");
  assert.equal((await d.alertaDosAgentes()).erro, "Token do GitHub recusado");
  const { cartoes } = await d.painelDoTime();
  const backend = cartoes.find((c) => c.nome === "backend");
  assert.equal(backend.tarefa_id, id);
  assert.equal(backend.acao, "Escrevendo testes");
  assert.equal(cartoes[0].nome, "orquestrador");

  await d.registrarBatida({ erro: null });
  assert.equal((await d.estadoAgentes()).erro, null, "erro nulo limpa o alerta");
  await rejeita(d.registrarBatida({ agentes: [{ nome: "Rm -rf" }] }), /Nome de agente/);

  await d.pausarAgentes(true);
  const fila = await d.filaDosAgentes();
  assert.equal(fila.pausado, true);
  assert.equal(fila.tarefas.length, 0);
  r = await d.registrarBatida({});
  assert.equal(r.pausado, true);
  await d.pausarAgentes(false);
});

test("comentário entra no histórico; texto vazio não", async () => {
  const id = await novaTarefa();
  await d.registrarEvento(id, "Rafael", "comentario", "Olhar o mobile também");
  await rejeita(d.registrarEvento(id, "Rafael", "comentario", ""), /texto/);
  await rejeita(d.registrarEvento(id, "Rafael", "hack", "x"), /Tipo/);
  await rejeita(d.registrarEvento(999999, "Rafael", "comentario", "x"), /não encontrada/);
  const ev = await d.listarEventos(id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].texto, "Olhar o mobile também");
});

test("detalhes técnicos entram no histórico com tipo próprio", async () => {
  const id = await novaTarefa();
  await d.registrarEvento(id, "orquestrador", "tecnico", "## Arquivos\n- apps/api/x.ts");
  const [ev] = await d.listarEventos(id);
  assert.equal(ev.tipo, "tecnico");
});

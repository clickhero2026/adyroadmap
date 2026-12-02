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

async function ateHomologacao() {
  const id = await novaTarefa();
  await d.enviarParaAgentes(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok" });
  await d.aprovarSpec(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "pronto_validar", link: "https://github.com/o/r/pull/10" });
  return id;
}

test("caminho até produção: merge na hmg, Rafael manda para produção, PR da dev e publicação", async () => {
  const id = await ateHomologacao();
  assert.ok((await d.prsParaAcompanhar()).some((x) => x.id === id && x.etapa_agente === "pronto_validar"));
  // Sem o Rafael mandar, o agente não abre produção.
  await rejeita(d.situacaoDoPr(id, { situacao: "mergeado", base: "dev" }), /hmg/);

  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg" });
  let t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "em_homologacao");
  assert.equal(t.status, "em_validacao");
  assert.ok(!(await d.prsParaAcompanhar()).some((x) => x.id === id), "na homologação não há PR para acompanhar");
  assert.ok(!(await d.filaDosAgentes()).tarefas.some((x) => x.id === id), "testar é vez do Rafael");

  await d.mandarParaProducao(id, "Rafael");
  t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "para_producao");
  assert.ok((await d.filaDosAgentes()).tarefas.some((x) => x.id === id), "agente de produção pega da fila");
  const ev = (await d.listarEventos(id)).at(-1);
  assert.equal(ev.tipo, "producao");
  assert.match(ev.texto, /pull\/10/, "o link da hmg fica no histórico");

  // No caminho de produção o agente só devolve o PR da dev ou trava.
  await rejeita(d.etapaPeloAgente(id, { etapa: "codando" }), /indo para produção/);
  await rejeita(d.etapaPeloAgente(id, { etapa: "pronto_producao" }), /link do PR/);
  await d.etapaPeloAgente(id, { etapa: "pronto_producao", link: "https://github.com/o/r/pull/11", texto: "PR de produção" });
  t = await d.buscarTarefa(id);
  assert.equal(t.link, "https://github.com/o/r/pull/11");
  await rejeita(d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg" }), /dev/);

  await rejeita(d.confirmarProducao(id, "Rafael"), /ainda não entrou em produção/);
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "dev" });
  t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "conferir_producao", "depois do merge, espera o Rafael conferir");
  assert.equal(t.status, "em_validacao");
  assert.ok(!(await d.prsParaAcompanhar()).some((x) => x.id === id));

  await d.confirmarProducao(id, "Rafael");
  t = await d.buscarTarefa(id);
  assert.equal(t.status, "concluida");
  assert.equal(t.etapa_agente, null);
  assert.equal((await d.listarEventos(id)).at(-1).tipo, "publicado");
  const time = await d.painelDoTime();
  assert.ok(time.tarefas.some((x) => x.id === id), "conferida aparece em Em produção");
});

test("agente não abre produção sozinho; travada no caminho de produção volta para produção", async () => {
  const id = await ateHomologacao();
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg" });
  await d.pedirAjuste(id, "Rafael", "O botão ficou torto");
  assert.equal((await d.buscarTarefa(id)).etapa_agente, "ajuste", "ajuste depois de testar volta para o código");
  await rejeita(d.etapaPeloAgente(id, { etapa: "pronto_producao", link: "https://github.com/o/r/pull/12" }), /não mandou/);
  await d.etapaPeloAgente(id, { etapa: "pronto_validar", link: "https://github.com/o/r/pull/13" });
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg" });
  await d.mandarParaProducao(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "bloqueado", texto: "Depende de outra mudança que só está na homologação" });
  await d.pedirAjuste(id, "Rafael", "Leve as duas");
  assert.equal((await d.buscarTarefa(id)).etapa_agente, "para_producao");
  await d.etapaPeloAgente(id, { etapa: "pronto_producao", link: "https://github.com/o/r/pull/14" });
  // PR de produção fechado sem merge: volta para a homologação, para mandar de novo quando quiser.
  await d.situacaoDoPr(id, { situacao: "fechado", base: "dev" });
  assert.equal((await d.buscarTarefa(id)).etapa_agente, "em_homologacao");
  // PR da hmg fechado sem merge trava a tarefa.
  const outra = await ateHomologacao();
  await d.situacaoDoPr(outra, { situacao: "fechado", base: "hmg" });
  assert.equal((await d.buscarTarefa(outra)).etapa_agente, "bloqueado");
  await rejeita(d.situacaoDoPr(outra, { situacao: "mergeado", base: "hmg" }), /não está esperando merge/);
});

test("problema ao conferir em produção vira pedido de ajuste no código", async () => {
  const id = await ateHomologacao();
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg" });
  await d.mandarParaProducao(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "pronto_producao", link: "https://github.com/o/r/pull/31" });
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "dev" });
  await d.pedirAjuste(id, "Rafael", "Em produção o botão não aparece");
  const t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "ajuste");
  assert.equal(t.status, "fazendo");
});

test("aprovar direto do PR para a homologação (merge feito antes de o orquestrador perceber)", async () => {
  const id = await ateHomologacao();
  await d.mandarParaProducao(id, "Rafael");
  const t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "para_producao");
  assert.match((await d.listarEventos(id)).at(-1).texto, /pull\/10/);
  // Antes do PR para a homologação, não dá.
  const outra = await novaTarefa();
  await d.enviarParaAgentes(outra, "Rafael");
  await d.etapaPeloAgente(outra, { etapa: "aguardando_ok" });
  await rejeita(d.mandarParaProducao(outra, "Rafael"), /não está pronta na homologação/);
});

test("tarefa concluída que ficou só na hmg pode ir para produção pelo link do PR", async () => {
  const semLink = await novaTarefa();
  await rejeita(d.mandarParaProducao(semLink, "Rafael"), /link do PR/);
  const id = await novaTarefa({ link: "https://github.com/o/r/pull/20" });
  await d.atualizarTarefa(id, { status: "concluida" });
  await d.mandarParaProducao(id, "Rafael", "Estava só na homologação");
  const t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "para_producao");
  assert.equal(t.status, "em_validacao", "volta a Em validação até entrar em produção");
  assert.equal(t.concluida_em, null);
  await d.etapaPeloAgente(id, { etapa: "pronto_producao", link: "https://github.com/o/r/pull/21" });
  assert.equal((await d.buscarTarefa(id)).etapa_agente, "pronto_producao");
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

test("quadro do Time: cada coluna é só vez do Rafael ou só vez dos agentes", async () => {
  const r = await import("../src/lib/rotulos.ts");
  for (const [etapa, info] of Object.entries(r.ETAPAS_AGENTE)) {
    if (etapa === "bloqueado") continue; // fica na faixa vermelha, fora das colunas
    for (const aprovada of [false, true]) {
      const chave = r.colunaDoFluxo({ etapa_agente: etapa, status: "fazendo" }, aprovada);
      const coluna = r.FLUXO_AGENTES.find((c) => c.chave === chave);
      assert.ok(coluna, `etapa ${etapa} sem coluna`);
      assert.equal(coluna.humano, info.vez === "rafael", `${etapa} está na coluna ${chave}`);
    }
  }
  assert.equal(r.colunaDoFluxo({ etapa_agente: "para_producao", status: "em_validacao" }, true), "preparar");
});

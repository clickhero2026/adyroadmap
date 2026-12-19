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
  t = await d.buscarTarefa(id);
  assert.equal(t.status, "fazendo", "começou a spec: já conta como Fazendo");
  assert.ok(t.iniciada_em, "data de início preenchida ao começar a spec");
  // Sem aprovação, o agente não passa para o código.
  await rejeita(d.etapaPeloAgente(id, { etapa: "codando" }), /não foi aprovada/);
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok", texto: "## Spec\n- passo 1" });
  assert.ok(!(await d.filaDosAgentes()).tarefas.some((x) => x.id === id), "esperando o Rafael sai da fila");
  assert.equal((await d.buscarTarefa(id)).status, "fazendo", "spec esperando aprovação continua Fazendo");
  await rejeita(d.etapaPeloAgente(id, { etapa: "codando" }), /esperando o Rafael/);

  await d.aprovarSpec(id, "Rafael");
  t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "aprovada");
  assert.equal(t.status, "fazendo");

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
    if (etapa === "bloqueado" || etapa === "guardada") continue; // faixa vermelha e bloco de guardadas, fora das colunas
    for (const aprovada of [false, true]) {
      const chave = r.colunaDoFluxo({ etapa_agente: etapa, status: "fazendo" }, aprovada);
      const coluna = r.FLUXO_AGENTES.find((c) => c.chave === chave);
      assert.ok(coluna, `etapa ${etapa} sem coluna`);
      assert.equal(coluna.humano, info.vez === "rafael", `${etapa} está na coluna ${chave}`);
    }
  }
  assert.equal(r.colunaDoFluxo({ etapa_agente: "para_producao", status: "em_validacao" }, true), "preparar");
});

// ---------- atualização em lote (06/12) ----------
// Datas fixas em São Paulo (UTC-3): 08/12/2026 é terça, 11/12/2026 é sexta.
const SP = (s) => new Date(`${s}-03:00`);

async function naHomologacao(n) {
  const id = await ateHomologacao();
  await sql`UPDATE tarefas SET link = ${`https://github.com/o/r/pull/${n}`} WHERE id = ${id}`;
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg" });
  return id;
}

async function limparAtualizacoes() {
  await sql`UPDATE tarefas SET atualizacao_id = NULL, etapa_agente = NULL WHERE etapa_agente = 'na_atualizacao' OR atualizacao_id IS NOT NULL`;
  await sql`DELETE FROM atualizacoes`;
}

test("agenda: próxima janela é terça ou sexta às 22h de São Paulo", async () => {
  const r = await import("../src/lib/rotulos.ts");
  assert.equal(r.proximaJanela(SP("2026-12-07T10:00:00")).toISOString(), SP("2026-12-08T22:00:00").toISOString(), "segunda → terça");
  assert.equal(r.proximaJanela(SP("2026-12-08T21:59:00")).toISOString(), SP("2026-12-08T22:00:00").toISOString(), "terça antes das 22h → hoje");
  assert.equal(r.proximaJanela(SP("2026-12-08T22:30:00")).toISOString(), SP("2026-12-11T22:00:00").toISOString(), "terça depois das 22h → sexta");
  assert.equal(r.proximaJanela(SP("2026-12-12T09:00:00")).toISOString(), SP("2026-12-15T22:00:00").toISOString(), "sábado → terça");
  assert.ok(r.horaDeMontar(SP("2026-12-08T12:00:00")));
  assert.ok(!r.horaDeMontar(SP("2026-12-08T11:59:00")), "antes do meio-dia ainda não monta");
  assert.ok(!r.horaDeMontar(SP("2026-12-09T15:00:00")), "quarta não é dia");
  assert.equal(r.janelaBR(SP("2026-12-11T22:00:00")), "sexta, 11/12 às 22h");
});

test("lote: aprovadas esperam, juntam no dia, Rafael aprova e o merge é no horário", async () => {
  await limparAtualizacoes();
  const a1 = await naHomologacao(101);
  const a2 = await naHomologacao(102);
  await d.mandarParaAtualizacao(a1, "Rafael");
  await d.mandarParaAtualizacao(a2, "Rafael", "Pode ir");
  let t = await d.buscarTarefa(a1);
  assert.equal(t.etapa_agente, "na_atualizacao");
  assert.equal(t.status, "em_validacao");
  assert.ok(!(await d.filaDosAgentes()).tarefas.some((x) => x.id === a1), "nenhum agente pega na hora");
  assert.match((await d.listarEventos(a1)).at(-1).texto, /próxima atualização[\s\S]*pull\/101/);

  // Fora do dia (quarta) ou antes do meio-dia: nada acontece.
  assert.deepEqual(await d.acaoDaAtualizacao(SP("2026-12-09T15:00:00")), { acao: null });
  assert.deepEqual(await d.acaoDaAtualizacao(SP("2026-12-08T10:00:00")), { acao: null });
  assert.equal((await d.painelDaAtualizacao()).esperando.length, 2);

  // Terça meio-dia: junta as duas e manda montar, com o histórico (o agente acha os PRs da hmg nele).
  let r = await d.acaoDaAtualizacao(SP("2026-12-08T12:05:00"));
  assert.equal(r.acao, "montar");
  assert.deepEqual(r.tarefas.map((x) => x.id), [a1, a2]);
  assert.ok(r.tarefas[0].eventos.some((e) => /pull\/101/.test(e.texto)));
  const aid = r.atualizacao.id;
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  assert.deepEqual(await d.acaoDaAtualizacao(SP("2026-12-08T12:10:00")), { acao: null }, "montando: não monta duas vezes");
  await rejeita(d.resultadoDaAtualizacao(aid, { status: "publicada" }), /não pode ir/);
  await rejeita(d.resultadoDaAtualizacao(aid, { status: "pronta" }), /link do PR/);
  await d.resultadoDaAtualizacao(aid, { status: "pronta", link: "https://github.com/o/r/pull/200", resumo: "Duas melhorias" });
  assert.match((await d.listarEventos(a1)).at(-1).texto, /pull\/200/);

  // Sem aprovação, o horário passa e nada sobe.
  assert.deepEqual(await d.acaoDaAtualizacao(SP("2026-12-08T22:05:00")), { acao: null });

  // Aprovada na quarta: sobe na sexta às 22h.
  await d.aprovarAtualizacao(aid, "Rafael", SP("2026-12-09T09:00:00"));
  let p = await d.painelDaAtualizacao();
  assert.equal(p.aberta.status, "aprovada");
  assert.equal(new Date(p.aberta.janela).toISOString(), SP("2026-12-11T22:00:00").toISOString());
  assert.deepEqual(await d.acaoDaAtualizacao(SP("2026-12-11T21:59:00")), { acao: null });
  r = await d.acaoDaAtualizacao(SP("2026-12-11T22:01:00"));
  assert.equal(r.acao, "publicar");
  assert.equal(r.atualizacao.link, "https://github.com/o/r/pull/200");

  await d.resultadoDaAtualizacao(aid, { status: "publicada" });
  t = await d.buscarTarefa(a2);
  assert.equal(t.etapa_agente, "conferir_producao");
  await d.confirmarVariasProducao([a1, a2], "Rafael");
  assert.equal((await d.buscarTarefa(a1)).status, "concluida");
  assert.equal((await d.listarEventos(a2)).at(-1).tipo, "publicado");
  p = await d.painelDaAtualizacao();
  assert.equal(p.aberta, null);
  assert.equal(p.recentes[0].id, aid);
});

test("lote: tarefa que não coube continua aprovada esperando o próximo pacote; tirar uma tarefa remonta e derruba a aprovação", async () => {
  await limparAtualizacoes();
  const [a, b, c] = [await naHomologacao(111), await naHomologacao(112), await naHomologacao(113)];
  for (const id of [a, b, c]) await d.mandarParaAtualizacao(id, "Rafael");
  await d.montarAtualizacaoAgora();
  let r = await d.acaoDaAtualizacao(SP("2026-12-09T15:00:00"));
  assert.equal(r.acao, "montar", "Montar agora vale em qualquer dia");
  const aid = r.atualizacao.id;
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await rejeita(d.tirarDaAtualizacao(a, "Rafael"), /montando/);
  await rejeita(d.resultadoDaAtualizacao(aid, { status: "pronta", link: "https://github.com/o/r/pull/300", fora: [{ id: 999999 }] }), /não está nesta/);
  await d.resultadoDaAtualizacao(aid, {
    status: "pronta",
    link: "https://github.com/o/r/pull/300",
    fora: [{ id: c, motivo: "Depende de outra mudança que ainda não foi aprovada." }],
  });
  let t = await d.buscarTarefa(c);
  assert.equal(t.etapa_agente, "na_atualizacao", "15/12: a aprovação do Rafael continua valendo");
  assert.equal(t.atualizacao_id, null);
  assert.match(t.fora_motivo, /Depende de outra/);
  assert.match((await d.listarEventos(c)).at(-1).texto, /ficou fora[\s\S]*Depende de outra[\s\S]*continua valendo/);
  assert.match((await d.painelDaAtualizacao()).esperando.find((x) => x.id === c).fora_motivo, /Depende de outra/);

  await d.aprovarAtualizacao(aid, "Rafael");
  await d.tirarDaAtualizacao(a, "Rafael");
  assert.equal((await d.buscarTarefa(a)).etapa_agente, "em_homologacao");
  r = await d.acaoDaAtualizacao(SP("2026-12-09T15:00:00"));
  assert.equal(r.acao, "montar", "o pacote é montado de novo sem ela");
  assert.equal(r.atualizacao.aprovada_por, null, "a aprovação cai porque o conteúdo mudou");
  assert.deepEqual(r.tarefas.map((x) => x.id), [b], "a que ficou fora hoje não entra sozinha no mesmo dia");

  // Nenhuma tarefa coube: cancela sem PR.
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await d.resultadoDaAtualizacao(aid, { status: "pronta", fora: [{ id: b, motivo: "Não há o que subir", voltar: true }] });
  assert.equal((await sql`SELECT status FROM atualizacoes WHERE id = ${aid}`)[0].status, "cancelada");
  assert.equal((await d.buscarTarefa(b)).etapa_agente, "em_homologacao", "com voltar: true vai para o Rafael");
  // Mesmo dia: a que ficou fora (c) não remonta sozinha...
  assert.equal((await d.acaoDaAtualizacao(new Date())).acao, null);
  // ...mas entra junto com a próxima aprovada, e o aviso some.
  await d.mandarParaAtualizacao(b, "Rafael");
  await d.montarAtualizacaoAgora();
  r = await d.acaoDaAtualizacao(SP("2026-12-09T15:00:00"));
  const aid2 = r.atualizacao.id;
  assert.deepEqual(r.tarefas.map((x) => x.id), [b, c]);
  assert.equal((await d.buscarTarefa(c)).fora_motivo, null);

  // Urgente tira do pacote e vai pelo caminho de uma tarefa só. Pacote vazio é cancelado.
  await d.mandarParaProducao(b, "Rafael");
  assert.equal((await d.buscarTarefa(b)).etapa_agente, "para_producao");
  assert.deepEqual((await d.painelDaAtualizacao()).aberta.tarefas.map((x) => x.id), [c]);
  await d.tirarDaAtualizacao(c, "Rafael");
  assert.equal((await d.buscarTarefa(c)).etapa_agente, "em_homologacao");
  assert.equal((await d.painelDaAtualizacao()).aberta, null);
  assert.equal((await sql`SELECT status FROM atualizacoes WHERE id = ${aid2}`)[0].status, "cancelada");
});

test("lote (15/12): pacote pronto hoje não é desmontado por aprovação nova; publicar agora sobe sem esperar o dia", async () => {
  await limparAtualizacoes();
  const [a, b] = [await naHomologacao(141), await naHomologacao(142)];
  const agora = new Date();
  // Hoje é dia de atualização, o dia todo (para o teste não depender do relógio).
  const agenda = { dias: [0, 1, 2, 3, 4, 5, 6], horaMontar: 0, horaPublicar: 24 };
  await d.mandarParaAtualizacao(a, "Rafael");
  let r = await d.acaoDaAtualizacao(agora, agenda);
  assert.equal(r.acao, "montar");
  const aid = r.atualizacao.id;
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await d.resultadoDaAtualizacao(aid, { status: "pronta", link: "https://github.com/o/r/pull/400" });

  // Chega outra aprovação: o pacote pronto fica como está e ela espera.
  await d.mandarParaAtualizacao(b, "Rafael");
  assert.deepEqual(await d.acaoDaAtualizacao(agora, agenda), { acao: null });
  let p = await d.painelDaAtualizacao();
  assert.equal(p.aberta.status, "pronta");
  assert.deepEqual(p.aberta.tarefas.map((x) => x.id), [a]);
  assert.deepEqual(p.esperando.map((x) => x.id), [b]);

  // Montou, mas os testes na VPS falharam: para, com o link do PR guardado.
  await d.montarAtualizacaoAgora(); // "Juntar ao pacote acima": o Rafael pediu, então remonta com as duas
  r = await d.acaoDaAtualizacao(agora, agenda);
  assert.deepEqual(r.tarefas.map((x) => x.id), [a, b]);
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await d.resultadoDaAtualizacao(aid, { status: "travada", erro: "Os testes na VPS falharam", link: "https://github.com/o/r/pull/401" });
  p = await d.painelDaAtualizacao();
  assert.equal(p.aberta.status, "travada");
  assert.equal(p.aberta.link, "https://github.com/o/r/pull/401");

  // Tentar de novo, pronta, e a exceção: publicar agora (qualquer dia), sem esperar terça ou sexta.
  await d.montarAtualizacaoAgora();
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await d.resultadoDaAtualizacao(aid, { status: "pronta", link: "https://github.com/o/r/pull/402" });
  await d.aprovarAtualizacao(aid, "Rafael", SP("2026-12-16T10:00:00"), undefined, true);
  p = await d.painelDaAtualizacao();
  assert.equal(new Date(p.aberta.janela).toISOString(), SP("2026-12-16T10:00:00").toISOString());
  r = await d.acaoDaAtualizacao(SP("2026-12-16T10:01:00"));
  assert.equal(r.acao, "publicar");
  assert.equal(r.atualizacao.link, "https://github.com/o/r/pull/402");
  await d.resultadoDaAtualizacao(aid, { status: "publicada" });
});

test("guardada: sai da vez do Rafael e da atualização até o grupo ficar pronto", async () => {
  await limparAtualizacoes();
  await sql`UPDATE tarefas SET etapa_agente = NULL WHERE etapa_agente = 'guardada'`;
  const [a, b] = [await naHomologacao(131), await naHomologacao(132)];
  await d.mandarParaAtualizacao(b, "Rafael");
  const pendente = await novaTarefa({ titulo: "Parte que ainda não chegou" });
  await d.guardarTarefa(a, "Rafael");
  await d.guardarTarefa(b, "Rafael");
  await rejeita(d.guardarTarefa(pendente, "Rafael"), /homologação/);
  let t = await d.buscarTarefa(a);
  assert.equal(t.etapa_agente, "guardada");
  assert.equal(t.status, "em_validacao");
  assert.equal((await d.painelDaAtualizacao()).esperando.length, 0, "guardada não espera atualização");
  const { tarefas } = await d.painelDoTime();
  assert.ok(!tarefas.some((x) => [a, b].includes(x.id) && x.etapa_agente !== "guardada"));
  let [g] = (await d.painelGuardadas()).filter((x) => x.guardadas.some((y) => y.id === a));
  assert.deepEqual(g.guardadas.map((x) => x.id).sort(), [a, b].sort());
  assert.ok(g.faltam.some((f) => f.id === pendente), "mostra o que falta do grupo");
  await d.tirarDaGuarda(a, "Rafael");
  assert.equal((await d.buscarTarefa(a)).etapa_agente, "em_homologacao");
  await rejeita(d.tirarDaGuarda(a, "Rafael"), /não está guardada/);
  await d.mandarParaAtualizacao(b, "Rafael");
  assert.equal((await d.buscarTarefa(b)).etapa_agente, "na_atualizacao", "Aprovado direto da guarda");
});

test("lote: aprovada não recebe tarefa nova; travada tenta de novo; desfazer volta as tarefas para a homologação", async () => {
  await limparAtualizacoes();
  const a = await naHomologacao(121);
  await d.mandarParaAtualizacao(a, "Rafael");
  let r = await d.acaoDaAtualizacao(SP("2026-12-08T13:00:00"));
  const aid = r.atualizacao.id;
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await d.resultadoDaAtualizacao(aid, { status: "pronta", link: "https://github.com/o/r/pull/400" });
  await d.aprovarAtualizacao(aid, "Rafael", SP("2026-12-08T14:00:00"));

  const nova = await naHomologacao(122);
  await d.mandarParaAtualizacao(nova, "Rafael");
  r = await d.acaoDaAtualizacao(SP("2026-12-08T15:00:00"));
  assert.deepEqual(r, { acao: null }, "a aprovada não muda; a nova espera a próxima");
  await rejeita(d.montarAtualizacaoAgora(), /já está aprovada/);

  // Testes falharam no horário: para e espera o Rafael.
  r = await d.acaoDaAtualizacao(SP("2026-12-08T22:00:00"));
  assert.equal(r.acao, "publicar");
  await rejeita(d.resultadoDaAtualizacao(aid, { status: "travada" }), /Explique/);
  await d.resultadoDaAtualizacao(aid, { status: "travada", erro: "Os testes do PR falharam" });
  assert.equal((await d.painelDaAtualizacao()).aberta.erro, "Os testes do PR falharam");
  await d.montarAtualizacaoAgora();
  r = await d.acaoDaAtualizacao(SP("2026-12-09T09:00:00"));
  assert.equal(r.acao, "montar");
  assert.deepEqual(r.tarefas.map((x) => x.id).sort(), [a, nova].sort(), "ao tentar de novo, leva também a nova");

  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await d.resultadoDaAtualizacao(aid, { status: "pronta", link: "https://github.com/o/r/pull/401" });
  await d.aprovarAtualizacao(aid, "Rafael", SP("2026-12-09T10:00:00"));
  await d.resultadoDaAtualizacao(aid, { status: "publicada" });
  await d.confirmarProducao(a, "Rafael");

  await d.desfazerAtualizacao(aid);
  r = await d.acaoDaAtualizacao(SP("2026-12-12T10:00:00"));
  assert.equal(r.acao, "desfazer");
  await d.resultadoDaAtualizacao(aid, { status: "falhou_desfazer", erro: "Conflito ao desfazer" });
  assert.equal((await d.painelDaAtualizacao()).recentes[0].erro, "Conflito ao desfazer");
  await d.desfazerAtualizacao(aid);
  await d.resultadoDaAtualizacao(aid, { status: "desfeita", link: "https://github.com/o/r/pull/402" });
  for (const id of [a, nova]) {
    const t = await d.buscarTarefa(id);
    assert.equal(t.etapa_agente, "em_homologacao", `tarefa ${id} volta para a homologação`);
    assert.equal(t.status, "em_validacao");
    assert.match((await d.listarEventos(id)).at(-1).texto, /desfeita[\s\S]*pull\/402/);
  }
  await rejeita(d.desfazerAtualizacao(aid), /publicada/);
});

test("teste automático na hmg: merge com testar leva ao agente testador; passou vai para o Rafael, falhou vai para ajuste", async () => {
  const id = await ateHomologacao();
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg", testar: true });
  let t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "testando_hmg");
  assert.equal(t.status, "fazendo", "teste automático é trabalho dos agentes: conta como Fazendo");
  assert.ok((await d.filaDosAgentes()).tarefas.some((x) => x.id === id), "o testador pega da fila");
  // Do teste só sai para em_homologacao ou ajuste.
  await rejeita(d.etapaPeloAgente(id, { etapa: "pronto_validar", link: "https://github.com/o/r/pull/11" }), /em_homologacao/);
  // Rafael não pede ajuste enquanto o agente testa (não é a vez dele).
  await rejeita(d.pedirAjuste(id, "Rafael", "mude X"), /não está esperando você/);

  await d.etapaPeloAgente(id, { etapa: "ajuste", agente: "testador", texto: "❌ Passo 2 falhou" });
  t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "ajuste");
  const ultimo = (await d.listarEventos(id)).at(-1);
  assert.equal(ultimo.autor, "testador");
  assert.match(ultimo.texto, /Passo 2 falhou/);

  // Agente corrige, novo PR, merge, teste passa.
  await d.etapaPeloAgente(id, { etapa: "pronto_validar", link: "https://github.com/o/r/pull/12" });
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg", testar: true });
  await d.etapaPeloAgente(id, { etapa: "em_homologacao", agente: "testador", texto: "✅ Tudo passou" });
  t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "em_homologacao");
  // Fora do teste, o agente não manda direto para a homologação.
  await d.pedirAjuste(id, "Rafael", "mais uma coisa");
  await rejeita(d.etapaPeloAgente(id, { etapa: "em_homologacao" }), /Etapa inválida/);
});

test("teste automático: o Rafael pode aprovar sem esperar o agente, e o registro aceita prints", async () => {
  const id = await ateHomologacao();
  await d.situacaoDoPr(id, { situacao: "mergeado", base: "hmg", testar: true });
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const arquivo = { name: "passo-1.png", size: png.length, arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.length) };
  const ev = await d.registrarEvento(id, "testador", "registro", "Passo 1 ✅", [arquivo]);
  const anexos = await d.listarAnexos(id);
  assert.ok(anexos.some((a) => a.evento_id === ev && a.nome === "passo-1.png"));
  await d.mandarParaAtualizacao(id, "Rafael");
  assert.equal((await d.buscarTarefa(id)).etapa_agente, "na_atualizacao");
  // O resultado do agente que chega depois é recusado (a tarefa já saiu do teste).
  await rejeita(d.etapaPeloAgente(id, { etapa: "em_homologacao" }), /./);
});

// ---------- Teste automático em produção (14/12) ----------

async function publicadaNoPacote(n) {
  const id = await naHomologacao(n);
  await d.mandarParaAtualizacao(id, "Rafael");
  await d.montarAtualizacaoAgora();
  const aid = (await d.painelDaAtualizacao()).aberta.id;
  await d.resultadoDaAtualizacao(aid, { status: "montando" });
  await d.resultadoDaAtualizacao(aid, { status: "pronta", link: `https://github.com/o/r/pull/${n + 1000}` });
  await d.aprovarAtualizacao(aid, "Rafael", SP("2026-12-09T10:00:00"));
  await d.resultadoDaAtualizacao(aid, { status: "publicada" });
  return { id, aid };
}
// Simula a espera da publicação em produção.
const passouEspera = (id) => sql`UPDATE tarefas SET teste_producao_em = now() - interval '20 minutes' WHERE id = ${id}`;

test("teste em produção: depois da publicação e da espera, o testador pega a tarefa; o resultado vai para o histórico", async () => {
  await limparAtualizacoes();
  await sql`UPDATE tarefas SET teste_producao = 'pulado' WHERE teste_producao IS NOT NULL`;
  const { id, aid } = await publicadaNoPacote(131);
  let t = await d.buscarTarefa(id);
  assert.equal(t.etapa_agente, "conferir_producao");
  assert.equal(t.teste_producao, "esperando");
  assert.equal(await d.proximoTesteProducao(), null, "espera a produção publicar");
  await passouEspera(id);
  assert.equal((await d.proximoTesteProducao()).id, id);

  // Time pausado: não testa.
  await d.pausarAgentes(true);
  assert.equal(await d.proximoTesteProducao(), null);
  await d.pausarAgentes(false);

  await rejeita(d.resultadoTesteProducao(id, { resultado: "passou", texto: "ok" }), /não está em teste/);
  await d.resultadoTesteProducao(id, { resultado: "testando" });
  assert.equal(await d.proximoTesteProducao(), null, "testando: não pega de novo");
  await rejeita(d.resultadoTesteProducao(id, { resultado: "passou" }), /relatório/);
  await rejeita(d.resultadoTesteProducao(id, { resultado: "talvez", texto: "x" }), /inválido/);
  await d.resultadoTesteProducao(id, { resultado: "passou", texto: "🧪 Passou em produção" });
  t = await d.buscarTarefa(id);
  assert.equal(t.teste_producao, "passou");
  assert.equal(t.etapa_agente, "conferir_producao", "quem confirma é o Rafael");
  const ultimo = (await d.listarEventos(id)).at(-1);
  assert.equal(ultimo.autor, "testador");
  assert.match(ultimo.texto, /Passou em produção/);
  assert.equal(await d.proximoAvisoProducao(), null, "passou não avisa no WhatsApp");
  const recente = (await d.painelDaAtualizacao()).recentes.find((r) => r.id === aid);
  assert.equal(recente.tarefas[0].teste_producao, "passou");
  await d.confirmarProducao(id, "Rafael");
});

test("teste em produção: falha gera um aviso só no WhatsApp; desfeita cancela o teste", async () => {
  await limparAtualizacoes();
  await sql`UPDATE tarefas SET teste_producao = 'pulado' WHERE teste_producao IS NOT NULL`;
  await sql`UPDATE whatsapp SET demandas_grupo_id = 'grupo-demandas@g.us' WHERE id = 1`;
  const { id, aid } = await publicadaNoPacote(141);
  await passouEspera(id);
  await d.resultadoTesteProducao(id, { resultado: "testando" });
  await d.resultadoTesteProducao(id, { resultado: "falhou", texto: "❌ Botão não abre" });
  assert.equal((await d.buscarTarefa(id)).teste_producao, "falhou");
  const aviso = await d.proximoAvisoProducao();
  assert.deepEqual(aviso.ids, [id]);
  assert.equal(aviso.grupoId, "grupo-demandas@g.us");
  assert.match(aviso.texto, /achou problema[\s\S]*Desfazer/);
  await d.marcarAvisoProducao(aviso.ids, true);
  assert.equal(await d.proximoAvisoProducao(), null, "avisa uma vez só");

  // Urgente que entra em produção e é desfeito no meio do teste: o resultado atrasado é recusado.
  const outra = await publicadaNoPacote(151);
  await passouEspera(outra.id);
  await d.resultadoTesteProducao(outra.id, { resultado: "testando" });
  await d.desfazerAtualizacao(outra.aid);
  assert.equal(await d.proximoTesteProducao(), null, "atualização sendo desfeita: não testa");
  await d.resultadoDaAtualizacao(outra.aid, { status: "desfeita", link: "https://github.com/o/r/pull/999" });
  const t = await d.buscarTarefa(outra.id);
  assert.equal(t.etapa_agente, "em_homologacao");
  assert.equal(t.teste_producao, null);
  await rejeita(d.resultadoTesteProducao(outra.id, { resultado: "passou", texto: "ok" }), /não está em teste/);
  assert.ok(aid);
});

test("teste em produção: o Rafael pede o teste das tarefas que já esperavam (puladas) e entra na vez na hora", async () => {
  await limparAtualizacoes();
  await sql`UPDATE tarefas SET teste_producao = 'pulado' WHERE teste_producao IS NOT NULL`;
  const { id } = await publicadaNoPacote(161);
  await sql`UPDATE tarefas SET teste_producao = 'pulado' WHERE id = ${id}`;
  assert.equal(await d.proximoTesteProducao(), null, "pulada não é testada sozinha");
  await rejeita(d.pedirTesteProducao([], "Rafael"), /Marque/);
  await d.pedirTesteProducao([id], "Rafael");
  assert.equal((await d.buscarTarefa(id)).teste_producao, "esperando");
  assert.equal((await d.proximoTesteProducao()).id, id, "sem esperar a publicação");
  assert.match((await d.listarEventos(id)).at(-1).texto, /Pediu o teste automático em produção/);
  // Já na fila: pedir de novo não duplica o registro.
  const antes = (await d.listarEventos(id)).length;
  await d.pedirTesteProducao([id], "Rafael");
  assert.equal((await d.listarEventos(id)).length, antes);
  // Fora da conferência em produção, recusa.
  await d.confirmarProducao(id, "Rafael");
  const outra = await naHomologacao(162);
  await rejeita(d.pedirTesteProducao([outra], "Rafael"), /não está esperando conferência/);
});

// ---------- Subtarefas e consulta pelos agentes (11/12) ----------

async function maeAprovada(campos = {}) {
  const id = await novaTarefa({ titulo: "Tela grande dividida", ...campos });
  await d.enviarParaAgentes(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok", texto: "Spec em 3 partes" });
  await d.aprovarSpec(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "codando", agente: "orquestrador" });
  return id;
}

test("subtarefas: só com a spec da principal aprovada", async () => {
  const id = await novaTarefa();
  await d.enviarParaAgentes(id, "Rafael");
  await rejeita(d.criarSubtarefas(id, { subtarefas: [{ titulo: "Parte 2", descricao: "x" }] }), /não foi aprovada/);
  const fora = await novaTarefa();
  await rejeita(d.criarSubtarefas(fora, { subtarefas: [{ titulo: "Parte 2", descricao: "x" }] }), /não está com os agentes/);
  const mae = await maeAprovada();
  await rejeita(d.criarSubtarefas(mae, { subtarefas: [] }), /lista/);
  await rejeita(d.criarSubtarefas(mae, { subtarefas: [{ titulo: "Sem descrição" }] }), /descrição/);
});

test("subtarefas: nascem aprovadas, ligadas à principal, e cada parte espera a anterior entrar na homologação", async () => {
  const mae = await maeAprovada({ peso: 3 });
  const criadas = await d.criarSubtarefas(mae, {
    subtarefas: [
      { titulo: "Parte 2: lista", descricao: "Fazer a lista.\nPronto quando: aparece" },
      { titulo: "Parte 3: filtros", descricao: "Filtros.\nPronto quando: filtra", peso: 1 },
      { titulo: "Parte 4: textos", descricao: "Textos soltos.", depende_da_anterior: false },
    ],
  });
  assert.equal(criadas.length, 3);
  const [p2, p3, p4] = await Promise.all(criadas.map((c) => d.buscarTarefa(c.id)));
  assert.equal(p2.tarefa_mae_id, mae);
  assert.equal(p2.espera_tarefa_id, mae, "a primeira parte espera a principal");
  assert.equal(p3.espera_tarefa_id, p2.id, "a seguinte espera a anterior");
  assert.equal(p4.espera_tarefa_id, null);
  assert.equal(p2.etapa_agente, "aprovada");
  assert.equal(p2.status, "a_fazer", "esperando não conta como fazendo");
  assert.equal(p4.status, "fazendo", "parte que não espera ninguém já conta como Fazendo");
  assert.ok(p4.iniciada_em);
  // Tela Time: a parte que espera fica em "Na fila", não em "Programando".
  const r = await import("../src/lib/rotulos.ts");
  const doTime = (await d.painelDoTime()).tarefas;
  const noTime = (id) => doTime.find((x) => x.id === id);
  assert.equal(noTime(p2.id).esperando_titulo, (await d.buscarTarefa(mae)).titulo);
  assert.equal(r.colunaDoFluxo(noTime(p2.id), true), "fila");
  assert.equal(noTime(p4.id).esperando_titulo, null);
  assert.equal(r.colunaDoFluxo(noTime(p4.id), true), "codigo");
  assert.equal(p2.peso, 3, "peso herdado da principal");
  assert.equal(p3.peso, 1);
  assert.equal(p2.objetivo_id, 1);
  assert.equal(p2.prazo, "2030-01-10");
  assert.ok(await d.specAprovada(p2.id), "aprovação herdada da spec da principal");
  const historicoMae = await d.listarEventos(mae);
  assert.match(historicoMae.at(-1).texto, /Parte 2: lista.*homologação/s);

  // Na fila: só a parte independente. As outras esperam.
  let fila = (await d.filaDosAgentes()).tarefas.map((t) => t.id);
  assert.ok(fila.includes(p4.id));
  assert.ok(!fila.includes(p2.id) && !fila.includes(p3.id));

  // A principal entra na homologação: a parte 2 vai para a fila, a 3 continua esperando.
  await d.etapaPeloAgente(mae, { etapa: "pronto_validar", link: "https://github.com/x/y/pull/9" });
  fila = (await d.filaDosAgentes()).tarefas.map((t) => t.id);
  assert.ok(!fila.includes(p2.id), "PR aberto ainda não é homologação");
  await d.situacaoDoPr(mae, { situacao: "mergeado", base: "hmg", link: "https://github.com/x/y/pull/9" });
  fila = (await d.filaDosAgentes()).tarefas.map((t) => t.id);
  assert.ok(fila.includes(p2.id));
  assert.ok(!fila.includes(p3.id));
  assert.equal((await d.buscarTarefa(p2.id)).status, "fazendo", "liberada: passa a contar como Fazendo");
  assert.equal((await d.buscarTarefa(p3.id)).status, "a_fazer", "a 3 continua esperando em A fazer");

  const partes = await d.parentesDaTarefa(p3);
  assert.equal(partes.mae.id, mae);
  assert.equal(partes.esperando.id, p2.id);
  assert.deepEqual((await d.parentesDaTarefa(await d.buscarTarefa(mae))).subtarefas.map((s) => s.id), [p2.id, p3.id, p4.id]);

  // Repetir (ex.: o agente rodou de novo) não duplica.
  const de_novo = await d.criarSubtarefas(mae, { subtarefas: [{ titulo: "parte 2: LISTA", descricao: "x" }, { titulo: "Parte 5", descricao: "y" }] });
  assert.deepEqual(de_novo.map((s) => s.ja_existia), [true, false]);
  assert.equal(de_novo[1].espera_tarefa_id, p2.id);
  assert.equal((await d.parentesDaTarefa(await d.buscarTarefa(mae))).subtarefas.length, 4);
});

test("consulta dos agentes: filtros por situação, busca e detalhe com principal e partes", async () => {
  const mae = await maeAprovada({ titulo: "Consulta: tarefa principal" });
  const [p2] = await d.criarSubtarefas(mae, { subtarefas: [{ titulo: "Consulta: parte 2", descricao: "Detalhe único zebra" }] });
  const feita = await novaTarefa({ titulo: "Consulta: já feita" });
  await d.atualizarTarefa(feita, { status: "concluida" });

  const busca = (await d.consultarTarefas({ busca: "Consulta:" })).tarefas;
  assert.deepEqual(busca.map((t) => t.titulo).sort(), ["Consulta: já feita", "Consulta: parte 2", "Consulta: tarefa principal"]);
  const abertas = (await d.consultarTarefas({ busca: "Consulta:", situacao: "abertas" })).tarefas.map((t) => t.id);
  assert.ok(!abertas.includes(feita) && abertas.includes(mae));
  const concluidas = (await d.consultarTarefas({ busca: "Consulta:", situacao: "concluidas" })).tarefas.map((t) => t.id);
  assert.deepEqual(concluidas, [feita]);
  assert.deepEqual((await d.consultarTarefas({ busca: "zebra" })).tarefas.map((t) => t.id), [p2.id], "busca na descrição");
  assert.deepEqual((await d.consultarTarefas({ ids: `${mae},${feita}` })).tarefas.map((t) => t.id).sort((a, b) => a - b), [mae, feita]);
  const comAgentes = (await d.consultarTarefas({ busca: "Consulta:", situacao: "agentes" })).tarefas;
  assert.equal(comAgentes.find((t) => t.id === mae).etapa_nome, "Programando");
  await rejeita(d.consultarTarefas({ situacao: "x" }), /situacao/);

  const det = (await d.consultarTarefa(p2.id)).tarefa;
  assert.equal(det.tarefa_mae.titulo, "Consulta: tarefa principal");
  assert.equal(det.esperando.id, mae);
  assert.ok(det.eventos.some((e) => e.tipo === "aprovacao"));
  assert.deepEqual((await d.consultarTarefa(mae)).tarefa.subtarefas.map((s) => s.titulo), ["Consulta: parte 2"]);
  assert.equal(await d.consultarTarefa(999999), null);
});

test("publicada por fora: pacote travado vira publicado e aprovadas + guardadas vão para conferir em produção", async () => {
  await limparAtualizacoes();
  const noPacote = await naHomologacao(301);
  const esperando = await naHomologacao(302);
  const guardada = await naHomologacao(303);
  const outra = await naHomologacao(304); // continua só na homologação
  await d.mandarParaAtualizacao(noPacote, "Rafael");
  const [pac] = await sql`INSERT INTO atualizacoes (status, erro) VALUES ('travada', 'testes da web') RETURNING id`;
  await sql`UPDATE tarefas SET atualizacao_id = ${pac.id} WHERE id = ${noPacote}`;
  await d.mandarParaAtualizacao(esperando, "Rafael");
  await d.guardarTarefa(guardada, "Rafael");

  await rejeita(d.publicadaPorFora("nada", "Rafael"), /http/);
  await rejeita(d.publicadaPorFora("https://github.com/o/r", "Rafael"), /link do PR/);
  const r = await d.publicadaPorFora("https://github.com/o/r/pull/700", "Rafael");
  assert.deepEqual(r, { id: pac.id, tarefas: 3 });

  const [a] = await sql`SELECT status, link, erro, publicada_em FROM atualizacoes WHERE id = ${pac.id}`;
  assert.equal(a.status, "publicada");
  assert.equal(a.link, "https://github.com/o/r/pull/700");
  assert.equal(a.erro, null);
  assert.ok(a.publicada_em);
  for (const id of [noPacote, esperando, guardada]) {
    const t = await d.buscarTarefa(id);
    assert.equal(t.etapa_agente, "conferir_producao", `tarefa ${id}`);
    assert.match((await d.listarEventos(id)).at(-1).texto, /homologação inteira[\s\S]*pull\/700/);
  }
  assert.equal((await d.buscarTarefa(outra)).etapa_agente, "em_homologacao");
  const painel = await d.painelDaAtualizacao();
  assert.equal(painel.aberta, null);
  assert.equal(painel.esperando.length, 0);
  await rejeita(d.desfazerAtualizacao(pac.id), /por fora do painel/);

  await d.confirmarVariasProducao([noPacote, guardada], "Rafael");
  assert.equal((await d.buscarTarefa(guardada)).status, "concluida");
});

test("publicada por fora: sem pacote aberto, cria um já publicado", async () => {
  await limparAtualizacoes();
  await sql`UPDATE tarefas SET etapa_agente = NULL WHERE etapa_agente = 'guardada'`;
  const t = await naHomologacao(305);
  await d.mandarParaAtualizacao(t, "Rafael");
  await sql`DELETE FROM atualizacoes`;
  const r = await d.publicadaPorFora("https://github.com/o/r/pull/701", "Rafael");
  assert.equal(r.tarefas, 1);
  const [a] = await sql`SELECT status FROM atualizacoes WHERE id = ${r.id}`;
  assert.equal(a.status, "publicada");
});

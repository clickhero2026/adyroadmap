// OKRs: importação, médias (views v_okr_*), escrita com histórico, desfazer e a conta do gráfico.
// Números e nomes fictícios: o repositório é público. Precisa de um Postgres vazio em TEST_DATABASE_URL.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { runMigrations } from "../scripts/migrate.mjs";
const { caminho, mesDaMeta, numeroBR, reaisCurto, trimestreDe } = await import("../src/lib/okrRotulos.ts");

const url = process.env.TEST_DATABASE_URL;
let sql, o;

const PAGINA = {
  plano: { nome: "Plano de teste 2031", pessoas: ["Ana", "Beto"], meta: { valor: 900, prazo: "2031-04-01", clientes: 9, ticket: 100 }, cenarios: { pessimista: 1800, realista: 2700, otimista: 3600 } },
  areas: [{ id: "b", nome: "Vendas", responsavel: "Beto", ordem: 2 }, { id: "a", nome: "Produto", responsavel: "Ana", ordem: 1 }],
  objetivos: [
    { id: "o1", area: "a", texto: "Lançar", prazo: "2031-04-01", ordem: 1 },
    { id: "o2", area: "a", texto: "Estabilizar", prazo: "", ordem: 2 },
    { id: "o3", area: "b", texto: "Vender", prazo: "", ordem: 1 },
    { id: "solto", area: "nao-existe", texto: "Sem área", ordem: 1 },
  ],
  resultados: [
    { id: "r1", objetivo: "o1", texto: "Versão nova", pct: 60, status: 1, ordem: 1, em: 1924992000000, autor: "Ana" },
    { id: "r2", objetivo: "o1", texto: "Site", pct: 0, status: 0, ordem: 2 },
    { id: "r3", objetivo: "o1", texto: "Pensar na estrutura", pct: 0, status: 0, definir: true, ordem: 3 },
    { id: "r4", objetivo: "o1", texto: "Retirado", pct: 100, status: 3, arquivado: true, ordem: 4 },
  ],
  acoes: [{ id: "x", area: "a", resultado: "r1", texto: "Testar", quem: ["Ana"], status: 0, prioridade: 1, mes: "2031-01" }],
  mrr: [{ id: "2031-01", valor: 250.5, clientes: 3 }],
  textos: [{ id: "missao", texto: "Ajudar" }, { id: "desconhecido", texto: "x" }],
  historico: [],
};

before(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL para rodar os testes");
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await admin.end();
  await runMigrations(url);
  process.env.DATABASE_URL = url;
  o = await import("../src/lib/okr.ts");
  sql = postgres(url, { max: 1, onnotice: () => {} });
});
after(async () => {
  await sql?.end();
  await globalThis.__sql?.end();
});
beforeEach(async () => {
  await sql`DELETE FROM okr_planos`;
  await o.importarOkr(JSON.stringify(PAGINA), "Ana");
});
const achar = (l, texto) => l.find((x) => x.texto === texto);

test("importa uma vez, na ordem, e ignora o que não tem lugar", async () => {
  const d = await o.lerOkr();
  assert.equal(d.plano.ano, 2031);
  assert.deepEqual(d.areas.map((a) => a.nome), ["Produto", "Vendas"]);
  assert.equal(d.objetivos.length, 3);
  assert.deepEqual(d.resultados.map((r) => r.texto), ["Versão nova", "Site", "Pensar na estrutura"]);
  assert.equal(achar(d.resultados, "Versão nova").atualizado_por, "Ana");
  assert.equal(d.acoes[0].resultado_id, achar(d.resultados, "Versão nova").id);
  assert.equal(d.mrr[0].valor, 250.5);
  assert.deepEqual(d.textos.map((t) => t.chave), ["missao"]);
  await assert.rejects(o.importarOkr(JSON.stringify(PAGINA), "Ana"), /já foi importado/);
  await assert.rejects(o.importarOkr("isto não é json", "Ana"), /Não reconheci/);
  await assert.rejects(o.importarOkr("{}", "Ana"), /Faltam/);
});

test("importação com erro no meio não deixa nada pela metade", async () => {
  await sql`DELETE FROM okr_planos`;
  const ruim = structuredClone(PAGINA);
  ruim.resultados[1].pct = 140;
  await assert.rejects(o.importarOkr(JSON.stringify(ruim), "Ana"), /0 a 100/);
  assert.equal(await o.lerOkr(), null);
});

test("médias: lembrete, retirado e objetivo vazio ficam fora da conta", async () => {
  const d = await o.lerOkr();
  assert.equal(achar(d.objetivos, "Lançar").andamento, 30);
  assert.equal(achar(d.objetivos, "Estabilizar").andamento, null);
  assert.deepEqual(d.areas.map((a) => a.andamento), [30, null]);
  assert.equal(d.plano.andamento, 30);
  assert.equal(d.areas[0].sem_prazo, 2);
});

test("salvar muda só o que veio, guarda autor e histórico, e desfaz", async () => {
  const id = achar((await o.lerOkr()).resultados, "Site").id;
  const h = await o.salvarOkr("resultado", id, { pct: 100, status: "concluido" }, "Beto");
  let d = await o.lerOkr();
  assert.equal(d.plano.andamento, 80);
  assert.equal(achar(d.resultados, "Site").atualizado_por, "Beto");
  assert.deepEqual(d.historico[0].mudancas, [
    { campo: "Quanto já foi feito", de: "0%", para: "100%" },
    { campo: "Status", de: "Não começou", para: "Concluído" },
  ]);
  assert.equal(await o.salvarOkr("resultado", id, { pct: 100 }, "Beto"), null); // nada mudou
  await o.desfazerOkr(h, "Ana");
  d = await o.lerOkr();
  assert.equal(achar(d.resultados, "Site").pct, 0);
  assert.equal(d.historico[0].acao, "desfez");
  await assert.rejects(o.desfazerOkr(h, "Ana"), /não pode ser desfeita/);
});

test("não desfaz por cima do que outro sócio salvou depois", async () => {
  const id = achar((await o.lerOkr()).resultados, "Site").id;
  const h = await o.salvarOkr("resultado", id, { pct: 20 }, "Ana");
  await o.salvarOkr("resultado", id, { proximo: "Publicar" }, "Beto");
  await assert.rejects(o.desfazerOkr(h, "Ana"), /já mudou de novo/);
  const r = achar((await o.lerOkr()).resultados, "Site");
  assert.deepEqual([r.pct, r.proximo], [20, "Publicar"]);
});

test("lembrete vira resultado ao salvar; retirar some da tela e volta ao desfazer", async () => {
  const id = achar((await o.lerOkr()).resultados, "Pensar na estrutura").id;
  await o.salvarOkr("resultado", id, { texto: "Estrutura pronta" }, "Ana");
  assert.equal(achar((await o.lerOkr()).resultados, "Estrutura pronta").lembrete, false);
  const h = await o.retirarOkr("resultado", id, "Ana");
  assert.equal(achar((await o.lerOkr()).resultados, "Estrutura pronta"), undefined);
  await o.desfazerOkr(h, "Ana");
  assert.ok(achar((await o.lerOkr()).resultados, "Estrutura pronta"));
});

test("cria objetivo, resultado e ação; MRR do mês e texto da base têm um registro só", async () => {
  let d = await o.lerOkr();
  await o.salvarOkr("objetivo", null, { area_id: d.areas[1].id, texto: "Crescer", prazo: "" }, "Ana");
  d = await o.lerOkr();
  await o.salvarOkr("resultado", null, { objetivo_id: achar(d.objetivos, "Crescer").id, texto: "Dez clientes", pct: 10, status: "em_andamento" }, "Ana");
  await o.salvarOkr("acao", null, { texto: "Ligar", area_id: String(d.areas[1].id), quem: ["Beto"], status: "nao_comecou", mes: "" }, "Ana");
  const h = await o.salvarOkr("mrr", null, { mes: "2031-02", valor: "1.250,50" }, "Ana");
  await o.salvarOkr("mrr", null, { mes: "2031-01", valor: "300" }, "Ana");
  await o.salvarOkr("texto", null, { chave: "missao", texto: "Outra" }, "Ana");
  d = await o.lerOkr();
  assert.equal(d.areas[1].andamento, 10);
  assert.equal(d.acoes.length, 2);
  assert.deepEqual(d.mrr.map((m) => m.valor), [300, 1250.5]);
  assert.equal(d.textos[0].texto, "Outra");
  await o.desfazerOkr(h, "Ana");
  assert.deepEqual((await o.lerOkr()).mrr.map((m) => m.mes), ["2031-01"]);
});

test("meta: valida, muda e desfaz", async () => {
  await assert.rejects(o.salvarOkr("meta", null, { meta_valor: "0" }, "Ana"), /valor em reais/);
  await assert.rejects(o.salvarOkr("meta", null, { meta_prazo: "" }, "Ana"), /data inválida/);
  const h = await o.salvarOkr("meta", null, { meta_valor: "1.000" }, "Ana");
  assert.equal((await o.lerOkr()).plano.meta_valor, 1000);
  await o.desfazerOkr(h, "Ana");
  assert.equal((await o.lerOkr()).plano.meta_valor, 900);
});

test("recusa dado inválido e item que não existe", async () => {
  const id = achar((await o.lerOkr()).resultados, "Site").id;
  await assert.rejects(o.salvarOkr("resultado", id, { pct: 101 }, "Ana"), /0 a 100/);
  await assert.rejects(o.salvarOkr("resultado", id, { status: "x" }, "Ana"), /opção inválida/);
  await assert.rejects(o.salvarOkr("resultado", id, { texto: " " }, "Ana"), /Escreva o texto/);
  await assert.rejects(o.salvarOkr("resultado", id, { prazo: "2031-02-30" }, "Ana"), /data inválida/);
  await assert.rejects(o.salvarOkr("resultado", 999999, { pct: 1 }, "Ana"), /não existe mais/);
  await assert.rejects(o.salvarOkr("resultado", null, { objetivo_id: 999999, texto: "x" }, "Ana"), /Objetivo não encontrado/);
  await assert.rejects(o.salvarOkr("mrr", null, { mes: "2029-01", valor: "1" }, "Ana"), /fora do planejamento/);
  await assert.rejects(o.salvarOkr("usuarios", 1, { papel: "admin" }, "Ana"), /Tipo inválido/);
  await assert.rejects(o.retirarOkr("meta", 1, "Ana"), /não pode ser retirado/);
});

test("gráfico: trimestre de hoje e caminho em linha reta", () => {
  assert.deepEqual(["2030-12-30", "2031-01-01", "2031-03-31", "2031-04-01", "2031-12-31", "2032-01-05"].map((d) => trimestreDe(d, 2031)), [1, 1, 1, 2, 4, 4]);
  const p = { ano: 2031, meta_valor: 900, meta_prazo: "2031-04-01", pessimista: 1800, realista: 2700, otimista: 3600 };
  assert.equal(mesDaMeta(p), 3); // até 1º de abril = fechar março
  assert.deepEqual([1, 2, 3].map((m) => caminho(p, 0, m)), [300, 600, 900]);
  assert.equal(caminho(p, 300, 1), 500);
  assert.equal(caminho(p, 0, 12, "otimista"), 3600);
  assert.equal(caminho({ ...p, meta_prazo: "2032-01-01" }, 0, 12), 900); // meta em dezembro
  assert.deepEqual(["1.250,50", "R$ 20.000", "1250.5", "", "abc"].map(numeroBR), [1250.5, 20000, 1250.5, null, null]);
  assert.equal(reaisCurto(8333), "R$ 8,3 mil");
});

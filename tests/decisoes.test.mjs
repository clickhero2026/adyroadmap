// Testes das decisões do board (src/lib/decisoes.ts): pedido pela tela e por "decidir:" no grupo dos sócios,
// fila do orquestrador (pegar uma vez só, travada volta), conclusão, aviso no grupo e limite por dia.
// Precisa de um Postgres vazio em TEST_DATABASE_URL; o banco é recriado do zero.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { runMigrations } from "../scripts/migrate.mjs";

const url = process.env.TEST_DATABASE_URL;
const SOCIOS = "120363111111111111@g.us";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
let sql;
let d;

const arquivo = (name, dados) => ({ name, size: dados.length, arrayBuffer: async () => dados });

before(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL para rodar os testes");
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await admin.end();
  await runMigrations(url);
  process.env.DATABASE_URL = url;
  process.env.SESSION_SECRET = "segredo-de-teste-com-mais-de-32-caracteres";
  process.env.APP_URL = "https://painel.teste";
  d = await import("../src/lib/decisoes.ts");
  sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`UPDATE whatsapp SET reunioes_grupo_id = ${SOCIOS} WHERE id = 1`;
});

after(async () => {
  await sql?.end();
  await globalThis.__sql?.end();
});

beforeEach(async () => {
  await sql`DELETE FROM decisoes`;
});

test("pedido pela tela entra na fila com texto e anexo; o orquestrador pega uma vez só", async () => {
  const id = await d.pedirDecisao(
    { pergunta: "Stripe ou Asaas para as assinaturas?", contexto: "Clientes querem Pix.", pedidaPor: "Rafael" },
    [arquivo("tabela.png", PNG)],
  );
  const fila = await d.filaDecisoes();
  assert.equal(fila.length, 1);
  assert.equal(fila[0].contexto, "Clientes querem Pix.");
  assert.equal(fila[0].anexos[0].nome, "tabela.png");
  assert.match(fila[0].anexos[0].url, /^\/api\/agentes\/decisoes\/anexos\/\d+$/);
  assert.equal(await d.iniciarDecisao(id), true);
  assert.equal(await d.iniciarDecisao(id), false);
  assert.equal((await d.filaDecisoes()).length, 0);
  await d.concluirDecisao(id, { parecer: "## Recomendação\nAsaas, confiança média.", recomendacao: "Asaas", custo_usd: 0.06 });
  const fim = await d.buscarDecisao(id);
  assert.equal(fim.status, "pronta");
  assert.equal(fim.custo_usd, "0.06");
  assert.equal(await d.proximoAvisoDecisao(), null); // pedido pela tela não avisa no grupo
});

test("análise travada há muito tempo volta para a fila", async () => {
  const id = await d.pedirDecisao({ pergunta: "Vale investir na Europa agora?", pedidaPor: "Jean" });
  await d.iniciarDecisao(id);
  await sql`UPDATE decisoes SET iniciada_em = now() - interval '2 hours' WHERE id = ${id}`;
  assert.equal((await d.filaDecisoes()).length, 1);
  assert.equal(await d.iniciarDecisao(id), true);
});

test("falha guarda o erro e pode ser repetida", async () => {
  const id = await d.pedirDecisao({ pergunta: "Vale investir na Europa agora?", pedidaPor: "Jean" });
  await d.iniciarDecisao(id);
  await d.concluirDecisao(id, { erro: "chave recusada" });
  assert.equal((await d.buscarDecisao(id)).status, "falhou");
  await d.repetirDecisao(id);
  assert.equal((await d.buscarDecisao(id)).status, "na_fila");
  await assert.rejects(() => d.concluirDecisao(id, { parecer: "x" }), /não está em análise/);
});

test("validações: pergunta curta e limite por dia", async () => {
  await assert.rejects(() => d.pedirDecisao({ pergunta: "curta", pedidaPor: "x" }), /pelo menos 10/);
  await sql`INSERT INTO decisoes (pergunta, pedida_por) SELECT 'pergunta antiga ' || g, 'x' FROM generate_series(1, ${d.LIMITE_POR_DIA}) g`;
  assert.equal(await d.pedidasHoje(), d.LIMITE_POR_DIA);
  assert.equal(d.textoRestantes(d.LIMITE_POR_DIA), "acabaram as 20 de hoje; amanhã zera");
  assert.equal(d.textoRestantes(19), "falta 1 de 20 hoje");
  await assert.rejects(() => d.pedirDecisao({ pergunta: "Stripe ou Asaas de novo?", pedidaPor: "x" }), /Limite/);
});

test("WhatsApp: decidir: no grupo dos sócios vira pedido e o parecer pronto volta para o grupo", async () => {
  const r = await d.receberDecisaoWhatsApp({
    grupoId: SOCIOS,
    texto: "Decidir com pesquisa: Stripe ou Asaas?\nHoje só cartão.\n500 assinaturas em 6 meses.",
    autor: "Vinicius",
    msgId: "ABC",
    arquivo: { mime: "application/pdf", base64: Buffer.from("%PDF-1.4 teste").toString("base64"), nome: "proposta.pdf" },
  });
  assert.match(r.resposta, /Recebi: "Stripe ou Asaas\?" \(com o arquivo\)/);
  assert.match(r.resposta, /faltam 19 de 20 hoje/);
  assert.match(r.resposta, /https:\/\/painel\.teste\/app\/decisoes\/\d+/);
  const [fila] = await d.filaDecisoes();
  assert.equal(fila.pesquisar, true);
  assert.equal(fila.contexto, "Hoje só cartão.\n500 assinaturas em 6 meses.");
  assert.equal(fila.anexos[0].nome, "proposta.pdf");
  await d.iniciarDecisao(fila.id);
  await d.concluirDecisao(fila.id, { parecer: "## Recomendação\nx", recomendacao: "**Asaas**, confiança média." });
  const aviso = await d.proximoAvisoDecisao();
  assert.equal(aviso.grupoId, SOCIOS);
  assert.equal(aviso.msgId, "ABC");
  assert.match(aviso.texto, /\*Asaas\*, confiança média\./);
  assert.match(aviso.texto, new RegExp(`/app/decisoes/${fila.id}`));
  await d.marcarAvisoDecisao(aviso.id, true);
  assert.equal(await d.proximoAvisoDecisao(), null);
});

test("WhatsApp: outros grupos e mensagens sem decidir são ignorados; pergunta vazia recebe ajuda", async () => {
  assert.equal((await d.receberDecisaoWhatsApp({ grupoId: "outro@g.us", texto: "decidir: Stripe ou Asaas?", autor: "x", msgId: null, arquivo: null })).resposta, null);
  assert.equal((await d.receberDecisaoWhatsApp({ grupoId: SOCIOS, texto: "bom dia", autor: "x", msgId: null, arquivo: null })).resposta, null);
  assert.match((await d.receberDecisaoWhatsApp({ grupoId: SOCIOS, texto: "decidir:", autor: "x", msgId: null, arquivo: null })).resposta, /decidir com pesquisa/);
  assert.equal((await sql`SELECT count(*)::int AS n FROM decisoes`)[0].n, 0);
});

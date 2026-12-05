// Testes das Anotações do Gemini da semanal dos sócios (src/lib/reunioes.ts): recebimento pelo Apps Script,
// filtro pelos convidados (só os sócios), resumo pela IA (trocada por funções conhecidas), mensagem para o grupo e reenvio.
// Precisa de um Postgres vazio em TEST_DATABASE_URL; o banco é recriado do zero.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { runMigrations } from "../scripts/migrate.mjs";

const url = process.env.TEST_DATABASE_URL;
const SOCIOS = "120363111111111111@g.us";
let sql;
let r; // src/lib/reunioes.ts

const TITULO = "Semanal - Marketing | Vendas | Produto - 2026/12/04 13:59 GMT-03:00 - Anotações do Gemini";
const EMAILS = "rafael@clickhero.com.br\njean@vendedormestre.com.br, rainato@marketinglabs.com.br";
const doc = (extra = {}) => ({
  docId: "1t3IkCGpLXyKOWIXXp5G_hEZWMIvvrxSWJRJ73VOzT7Y",
  titulo: TITULO,
  link: "https://docs.google.com/document/d/1t3IkCGpLXyKOWIXXp5G_hEZWMIvvrxSWJRJ73VOzT7Y/edit",
  texto: "Resumo\nJean vai mandar a tabela de preços na segunda.\nPróximas etapas\n...",
  convidados: ["rafael@clickhero.com.br", "Jean@VendedorMestre.com.br", "rainato@marketinglabs.com.br"],
  ...extra,
});

before(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL para rodar os testes");
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await admin.end();
  await runMigrations(url);
  process.env.DATABASE_URL = url;
  process.env.SESSION_SECRET = "segredo-de-teste-com-mais-de-32-caracteres";
  r = await import("../src/lib/reunioes.ts");
  sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`UPDATE whatsapp SET grupos = ${sql.json([{ id: SOCIOS, nome: "Sócios ady" }, { id: "outro@g.us", nome: "Diretores" }])} WHERE id = 1`;
});

after(async () => {
  await sql?.end();
  await globalThis.__sql?.end();
});

beforeEach(async () => {
  r.usarResumidor(async () => "*Decisões*\n• Teste grátis com 3 posts");
  await sql`DELETE FROM reunioes`;
  await r.salvarConfigReunioes({ grupo_id: SOCIOS, ativo: true, emails: EMAILS });
});

test("com o envio ligado, a reunião recebida vai para o grupo com resumo e link", async () => {
  const rec = await r.receberReuniao(doc());
  assert.equal(rec.nova, true);
  assert.equal(rec.status, "pendente");

  const envio = await r.proximoPasso();
  assert.equal(envio.grupoId, SOCIOS);
  assert.match(envio.texto, /^📝 \*Semanal - Marketing \| Vendas \| Produto\* · 04\/12/);
  assert.match(envio.texto, /Teste grátis com 3 posts/);
  assert.match(envio.texto, /docs\.google\.com\/document\/d\/1t3Ik/);

  await r.registrarEnvioReuniao(envio.id, true);
  assert.equal(await r.proximoPasso(), null);
  const [l] = await r.ultimasReunioes();
  assert.equal(l.status, "enviada");
});

test("o mesmo documento não entra duas vezes", async () => {
  await r.receberReuniao(doc());
  const de_novo = await r.receberReuniao(doc({ texto: "outro texto" }));
  assert.equal(de_novo.nova, false);
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM reunioes`;
  assert.equal(n, 1);
});

test("só vale reunião com exatamente os sócios como convidados", async () => {
  const comDiogo = await r.receberReuniao(doc({ docId: "abcdefghij123", convidados: [...doc().convidados, "diogo@ady.com"] }));
  assert.equal(comDiogo.ignorada, true);
  const faltaUm = await r.receberReuniao(doc({ docId: "abcdefghij124", convidados: doc().convidados.slice(0, 2) }));
  assert.equal(faltaUm.ignorada, true);
  const semLista = await r.receberReuniao(doc({ docId: "abcdefghij125", convidados: undefined }));
  assert.equal(semLista.ignorada, true);
  // Nome diferente não importa: vale pelos convidados (maiúsculas não contam).
  assert.equal((await r.receberReuniao(doc({ titulo: "Reunião extra - 2026/12/10 10:00 GMT-03:00 - Anotações do Gemini" }))).nova, true);
});

test("e-mails da tela", async () => {
  assert.deepEqual(r.normalizarEmails(" B@x.com\na@x.com, b@x.com "), ["a@x.com", "b@x.com"]);
  await assert.rejects(() => r.salvarConfigReunioes({ grupo_id: SOCIOS, ativo: true, emails: "a@x.com\nnao-e-email" }), /inválido/);
  await assert.rejects(() => r.salvarConfigReunioes({ grupo_id: SOCIOS, ativo: true, emails: "a@x.com" }), /e-mails dos sócios/);
});

test("com o envio desligado, só guarda; o botão libera para o grupo", async () => {
  await r.salvarConfigReunioes({ grupo_id: SOCIOS, ativo: false, emails: EMAILS });
  const rec = await r.receberReuniao(doc());
  assert.equal(rec.status, "recebida");
  assert.equal(await r.proximoPasso(), null); // faz o resumo, mas não manda
  const [l] = await r.ultimasReunioes();
  assert.ok(l.resumo);

  await r.liberarReuniao(rec.id);
  const envio = await r.proximoPasso();
  assert.equal(envio.id, rec.id);
});

test("IA falhando: tenta 3 vezes e manda só com o link", async () => {
  r.usarResumidor(async () => {
    throw new Error("fora do ar");
  });
  await r.receberReuniao(doc());
  assert.equal(await r.proximoPasso(), null);
  assert.equal(await r.proximoPasso(), null);
  const envio = await r.proximoPasso();
  assert.match(envio.texto, /resumo automático não ficou pronto/);
  assert.match(envio.texto, /docs\.google\.com/);
});

test("falha no WhatsApp fica marcada e pode ser reenviada", async () => {
  await r.receberReuniao(doc());
  const envio = await r.proximoPasso();
  await r.registrarEnvioReuniao(envio.id, false, "WhatsApp caiu");
  assert.equal(await r.proximoPasso(), null);
  let [l] = await r.ultimasReunioes();
  assert.equal(l.status, "falhou");
  assert.equal(l.erro, "WhatsApp caiu");
  await r.liberarReuniao(envio.id);
  [l] = await r.ultimasReunioes();
  assert.equal(l.status, "pendente");
  assert.ok(await r.proximoPasso());
});

test("valida o que chega do Apps Script", async () => {
  await assert.rejects(() => r.receberReuniao(doc({ link: "https://exemplo.com/x" })), /Google Docs/);
  await assert.rejects(() => r.receberReuniao(doc({ texto: "  " })), /texto vazio/);
  await assert.rejects(() => r.receberReuniao(doc({ docId: "../../x" })), /docId/);
  await assert.rejects(() => r.salvarConfigReunioes({ grupo_id: "", ativo: true, emails: EMAILS }), /grupo dos sócios/);
});

test("token do Apps Script", () => {
  const req = (t) => new Request("http://x/api/reunioes", { headers: { authorization: `Bearer ${t}` } });
  assert.equal(r.tokenReunioesValido(req(r.tokenReunioes())), true);
  assert.equal(r.tokenReunioesValido(req("errado")), false);
  const script = r.scriptGoogle("https://roadmap.useady.com.br/", ["a@x.com", "b@x.com"]);
  assert.match(script, /https:\/\/roadmap\.useady\.com\.br\/api\/reunioes/);
  assert.ok(script.includes(r.tokenReunioes()));
  assert.ok(script.includes('const SOCIOS = ["a@x.com","b@x.com"];'));
  new Function(script); // o script gerado é JavaScript válido
});

test("título sem data usa a data de hoje", () => {
  assert.deepEqual(r.partesDoTitulo(TITULO), { nome: "Semanal - Marketing | Vendas | Produto", data: "2026-12-04" });
  const t = r.textoReuniao({ titulo: "Reunião X - Anotações do Gemini", link: "https://docs.google.com/d", resumo: "ok" }, "2026-12-11");
  assert.match(t, /^📝 \*Reunião X\* · 11\/12/);
});

// Testes dos anexos (src/lib/dados.ts): tipos aceitos, conferência do conteúdo, limites, comentário só com anexo e exclusão.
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

// Arquivo como o navegador manda (name, size, arrayBuffer).
const arquivo = (name, bytes) => {
  const b = Buffer.from(bytes);
  return { name, size: b.length, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
};
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n");
const rejeita = (p, msg) => assert.rejects(p, (e) => e instanceof d.ErroValidacao && msg.test(e.message));
const novaTarefa = () => d.criarTarefa({ objetivo_id: 1, titulo: "Tela de regras", descricao: "Fazer X", prazo: "2030-01-10" });

test("nova tarefa com print e PDF guarda os dois, sem os bytes na listagem", async () => {
  const id = await d.criarTarefaComAnexos(
    { objetivo_id: 1, titulo: "Com anexos" },
    "Rafael",
    [arquivo("tela.png", PNG), arquivo("briefing.pdf", PDF)],
  );
  const anexos = await d.listarAnexos(id);
  assert.deepEqual(anexos.map((a) => [a.nome, a.tipo, a.evento_id]), [
    ["tela.png", "image/png", null],
    ["briefing.pdf", "application/pdf", null],
  ]);
  assert.equal(anexos[0].dados, undefined);
  assert.equal(anexos[0].url, `/api/agentes/anexos/${anexos[0].id}`);
  const a = await d.buscarAnexo(anexos[1].id);
  assert.ok(Buffer.from(a.dados).equals(PDF));
});

test("arquivo inválido não cria a tarefa pela metade", async () => {
  const antes = (await sql`SELECT count(*)::int AS n FROM tarefas`)[0].n;
  await rejeita(d.criarTarefaComAnexos({ objetivo_id: 1, titulo: "X" }, "Rafael", [arquivo("virus.exe", [1, 2])]), /PDF ou imagem/);
  await rejeita(d.criarTarefaComAnexos({ objetivo_id: 1, titulo: "X" }, "Rafael", [arquivo("falso.png", [1, 2, 3])]), /não parece/);
  assert.equal((await sql`SELECT count(*)::int AS n FROM tarefas`)[0].n, antes);
});

test("limites de tamanho e quantidade", async () => {
  const id = await novaTarefa();
  const grande = { name: "grande.pdf", size: 16 * 1024 * 1024, arrayBuffer: async () => PDF.buffer };
  await rejeita(d.anexarNaTarefa(id, "Rafael", [grande]), /passa de 15 MB/);
  const muitos = Array.from({ length: 11 }, (_, i) => arquivo(`p${i}.png`, PNG));
  await rejeita(d.anexarNaTarefa(id, "Rafael", muitos), /no máximo 10/);
  await rejeita(d.anexarNaTarefa(id, "Rafael", []), /Escolha um arquivo/);
});

test("comentário só com anexo entra no histórico com texto vazio", async () => {
  const id = await novaTarefa();
  await rejeita(d.registrarEvento(id, "Rafael", "comentario", "  "), /texto ou anexe/);
  const ev = await d.registrarEvento(id, "Rafael", "comentario", "", [arquivo("print.png", PNG)]);
  const [e] = await d.listarEventos(id);
  assert.equal(e.id, ev);
  assert.equal(e.texto, "");
  assert.deepEqual(e.anexos.map((a) => [a.nome, a.evento_id]), [["print.png", ev]]);
});

test("pedido de ajuste com print fica no evento do ajuste", async () => {
  const id = await novaTarefa();
  await d.enviarParaAgentes(id, "Rafael");
  await d.etapaPeloAgente(id, { etapa: "aguardando_ok", texto: "Spec" });
  await d.pedirAjuste(id, "Rafael", "O botão está aqui", [arquivo("onde.png", PNG)]);
  const ajuste = (await d.listarEventos(id)).find((e) => e.tipo === "ajuste");
  assert.equal(ajuste.anexos.length, 1);
  // Na fila dos agentes, a tarefa vem com a lista de anexos.
  const t = (await d.filaDosAgentes()).tarefas.find((x) => x.id === id);
  assert.equal(t.anexos.length, 1);
  assert.equal(t.eventos.find((e) => e.tipo === "ajuste").anexos[0].nome, "onde.png");
});

test("só anexo da tarefa pode ser tirado; apagar a tarefa leva os anexos", async () => {
  const id = await novaTarefa();
  await d.anexarNaTarefa(id, "Rafael", [arquivo("a.png", PNG)]);
  await d.registrarEvento(id, "Rafael", "comentario", "veja", [arquivo("b.png", PNG)]);
  const [daTarefa, doHistorico] = await d.listarAnexos(id);
  await rejeita(d.excluirAnexo(id, doHistorico.id), /histórico/);
  await rejeita(d.excluirAnexo(id + 1000, daTarefa.id), /não encontrado/);
  await d.excluirAnexo(id, daTarefa.id);
  assert.equal((await d.listarAnexos(id)).length, 1);
  await d.excluirTarefa(id);
  assert.equal((await sql`SELECT count(*)::int AS n FROM anexos WHERE tarefa_id = ${id}`)[0].n, 0);
});

test("HEIC que não dá para converter fica como veio", async () => {
  const id = await novaTarefa();
  const heic = [0, 0, 0, 0x18, ...Buffer.from("ftypheic"), 0, 0, 0, 0];
  await d.anexarNaTarefa(id, "Rafael", [arquivo("foto.HEIC", heic)]);
  const [a] = await d.listarAnexos(id);
  assert.equal(a.nome, "foto.HEIC");
  assert.equal(a.tipo, "image/heic");
});

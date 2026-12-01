// Formatação do histórico (src/lib/formatacao.ts). Não usa banco.
import { test } from "node:test";
import assert from "node:assert/strict";
const m = await import("../src/lib/formatacao.ts");
const { blocos, trechos } = m.blocos ? m : m.default;

test("negrito e código viram trechos", () => {
  assert.deepEqual(trechos("a **b** `c`"), [
    { tipo: "texto", texto: "a " },
    { tipo: "negrito", texto: "b" },
    { tipo: "texto", texto: " " },
    { tipo: "codigo", texto: "c" },
  ]);
});

test("mensagem do orquestrador: título em negrito, lista e lista numerada", () => {
  const b = blocos("**O que já está pronto**\n- um\n- dois\n\n**Escolha**\n1. **(Recomendo)** A\n2. B\n\nDepois, responda.");
  assert.deepEqual(b.map((x) => x.tipo), ["titulo", "lista", "titulo", "lista", "paragrafo"]);
  assert.equal(b[1].ordenada, false);
  assert.equal(b[1].itens.length, 2);
  assert.equal(b[3].ordenada, true);
  assert.equal(b[3].itens[0][0].tipo, "negrito");
});

test("texto comum continua igual, com quebras de linha", () => {
  const b = blocos("continue\nagora");
  assert.equal(b.length, 1);
  assert.equal(b[0].tipo, "paragrafo");
  assert.equal(b[0].linhas.length, 2);
});

test("asterisco solto não quebra", () => {
  assert.deepEqual(trechos("2 * 3"), [{ tipo: "texto", texto: "2 * 3" }]);
});

test("tabela em Markdown vira tabela (a linha de traços some)", () => {
  const b = blocos("Antes\n\n| Rotina | Quando |\n|---|---|\n| **Otimizador** | 06:00 |\n| Regras | 30 min |\n\nDepois");
  assert.deepEqual(b.map((x) => x.tipo), ["paragrafo", "tabela", "paragrafo"]);
  assert.equal(b[1].cabecalho.length, 2);
  assert.equal(b[1].linhas.length, 2);
  assert.equal(b[1].linhas[0][0][0].tipo, "negrito");
  assert.equal(b[1].linhas[1][1][0].texto, "30 min");
});

test("citação e separador", () => {
  const b = blocos("> Obs.: o título fala em posts\n> segunda linha\n\n---\n\nFim");
  assert.deepEqual(b.map((x) => x.tipo), ["citacao", "separador", "paragrafo"]);
  assert.equal(b[0].linhas.length, 2);
  assert.equal(b[0].linhas[0][0].texto, "Obs.: o título fala em posts");
});

test("lista com hífen não vira separador", () => {
  const b = blocos("- um\n- dois");
  assert.deepEqual(b.map((x) => x.tipo), ["lista"]);
});

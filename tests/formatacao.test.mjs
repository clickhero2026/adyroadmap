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

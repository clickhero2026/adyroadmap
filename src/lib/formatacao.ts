// Formatação simples dos textos do histórico (o orquestrador escreve em Markdown).
// Só o básico: títulos, listas, negrito e código. Nada vira HTML cru; a tela monta os elementos.

export type Trecho = { tipo: "texto" | "negrito" | "codigo"; texto: string };
export type Bloco =
  | { tipo: "titulo"; trechos: Trecho[] }
  | { tipo: "paragrafo"; linhas: Trecho[][] }
  | { tipo: "lista"; ordenada: boolean; itens: Trecho[][] };

export function trechos(linha: string): Trecho[] {
  const out: Trecho[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let i = 0;
  for (const m of linha.matchAll(re)) {
    if (m.index! > i) out.push({ tipo: "texto", texto: linha.slice(i, m.index) });
    out.push(m[1] !== undefined ? { tipo: "negrito", texto: m[1] } : { tipo: "codigo", texto: m[2] });
    i = m.index! + m[0].length;
  }
  if (i < linha.length) out.push({ tipo: "texto", texto: linha.slice(i) });
  return out;
}

const ITEM = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/;
const TITULO = /^\s*#{1,6}\s+(.*)$/;
// Linha inteira em negrito ("**O que já está pronto**") funciona como título.
const TITULO_NEGRITO = /^\s*\*\*([^*]+)\*\*:?\s*$/;

export function blocos(texto: string): Bloco[] {
  const out: Bloco[] = [];
  let atual: Bloco | null = null;
  const fechar = () => {
    if (atual) out.push(atual);
    atual = null;
  };
  for (const linha of texto.replace(/\r\n/g, "\n").split("\n")) {
    if (!linha.trim()) {
      fechar();
      continue;
    }
    const t = linha.match(TITULO) ?? linha.match(TITULO_NEGRITO);
    if (t) {
      fechar();
      out.push({ tipo: "titulo", trechos: trechos(t[1].trim()) });
      continue;
    }
    const item = linha.match(ITEM);
    if (item) {
      const ordenada = item[2] !== undefined;
      const a = atual as Bloco | null;
      if (!(a && a.tipo === "lista" && a.ordenada === ordenada)) {
        fechar();
        atual = { tipo: "lista", ordenada, itens: [] };
      }
      (atual as unknown as { itens: Trecho[][] }).itens.push(trechos(item[3]));
      continue;
    }
    const a = atual as Bloco | null;
    if (a && a.tipo === "paragrafo") a.linhas.push(trechos(linha.trim()));
    else {
      fechar();
      atual = { tipo: "paragrafo", linhas: [trechos(linha.trim())] };
    }
  }
  fechar();
  return out;
}

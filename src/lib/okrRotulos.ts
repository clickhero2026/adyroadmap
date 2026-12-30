// OKRs: rótulos, formatos e a conta do gráfico de MRR. Sem acesso ao banco: serve ao servidor e ao navegador.

export const STATUS_OKR = [
  ["nao_comecou", "Não começou"],
  ["em_andamento", "Em andamento"],
  ["em_risco", "Em risco"],
  ["concluido", "Concluído"],
] as const;
export const NOME_STATUS_OKR: Record<string, string> = Object.fromEntries(STATUS_OKR);
export const PRIORIDADES_OKR = ["", "Alta", "Média", "Baixa"];
export const FREQUENCIAS_OKR = ["Único", "Semanal", "Quinzenal", "Mensal"];

export const BASE_OKR: [string, [string, string, string][]][] = [
  ["Missão, visão e valores", [
    ["missao", "Missão", "Por que o ady existe?"],
    ["visao", "Visão", "Onde o ady quer chegar?"],
    ["valores", "Valores", "Do que não abrimos mão?"],
  ]],
  ["Forças e riscos (SWOT)", [
    ["forcas", "Forças", "O que já fazemos bem?"],
    ["fraquezas", "Fraquezas", "Onde precisamos melhorar?"],
    ["oportunidades", "Oportunidades", "O que o mercado abre para nós?"],
    ["ameacas", "Ameaças", "O que pode nos atrapalhar?"],
  ]],
  ["Modelo de negócio (Canvas)", [
    ["c-parceiros", "Parceiros-chave", ""],
    ["c-atividades", "Atividades-chave", ""],
    ["c-recursos", "Recursos-chave", ""],
    ["c-proposta", "Proposta de valor", ""],
    ["c-relacao", "Relacionamento com o cliente", ""],
    ["c-canais", "Canais", ""],
    ["c-segmentos", "Segmento de clientes", ""],
    ["c-custos", "Estrutura de custos", ""],
    ["c-receitas", "Fluxo de receitas", ""],
  ]],
];
export const NOME_TEXTO_OKR: Record<string, string> = Object.fromEntries(BASE_OKR.flatMap(([, l]) => l.map(([k, n]) => [k, n])));

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** "2027-03" -> "mar/27" */
export const mesCurto = (m?: string | null) => (m ? `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}` : "");
/** Dezembro do ano anterior e os 12 meses do plano: índice 0 a 12. */
export const mesesDoPlano = (ano: number) => [
  `${ano - 1}-12`,
  ...MESES.map((_, i) => `${ano}-${String(i + 1).padStart(2, "0")}`),
];

export const reais = (v: number) =>
  `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const reaisCurto = (v: number) =>
  v >= 1000 ? `R$ ${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : reais(Math.round(v));

/** Número digitado à brasileira ("1.250,50", "R$ 20.000", "1250.5"). Nulo quando não há número. */
export function numeroBR(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").replace(/[^\d.,-]/g, "");
  if (!s) return null;
  s = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/\.(?=\d{3}(\D|$))/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ---------- gráfico de MRR com foco no trimestre ----------

/** Trimestre em foco: o de hoje. Antes do ano do plano é o 1º; depois, o 4º. */
export function trimestreDe(hoje: string, ano: number) {
  const a = Number(hoje.slice(0, 4));
  if (a < ano) return 1;
  if (a > ano) return 4;
  return Math.ceil(Number(hoje.slice(5, 7)) / 3);
}

export type MetaMrr = { ano: number; meta_valor: number; meta_prazo: string; pessimista: number; realista: number; otimista: number };
export type Cenario = "pessimista" | "realista" | "otimista";

/** Mês (1 a 12) em que a meta precisa estar batida: o da véspera do prazo (1º de abril -> março). */
export function mesDaMeta(p: MetaMrr) {
  const [a, m, d] = p.meta_prazo.split("-").map(Number);
  const v = new Date(Date.UTC(a, m - 1, d - 1));
  return Math.min(12, Math.max(1, (v.getUTCFullYear() - p.ano) * 12 + v.getUTCMonth() + 1));
}

/**
 * Caminho em linha reta para o gráfico: do MRR do dezembro anterior (ou zero) até a meta, e da meta até o cenário de
 * dezembro. É só uma referência visual, não uma meta combinada.
 */
export function caminho(p: MetaMrr, inicio: number, mes: number, cenario: Cenario = "realista") {
  const alvo = mesDaMeta(p);
  if (mes <= alvo) return inicio + ((p.meta_valor - inicio) * mes) / alvo;
  return p.meta_valor + ((p[cenario] - p.meta_valor) * (mes - alvo)) / (12 - alvo);
}

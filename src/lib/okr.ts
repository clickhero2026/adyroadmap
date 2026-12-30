// OKRs dos sócios: leitura, escrita com histórico, desfazer e importação. As médias vêm das views v_okr_* (0028_okrs.sql).
import { db } from "./db";
import { ErroValidacao } from "./dados";
import {
  FREQUENCIAS_OKR, NOME_STATUS_OKR, NOME_TEXTO_OKR, PRIORIDADES_OKR, mesCurto, mesesDoPlano, numeroBR, reais,
} from "./okrRotulos";
import { dataBR } from "./rotulos";

export type PlanoOkr = {
  id: number; ano: number; nome: string; pessoas: string[]; meta_valor: number; meta_prazo: string;
  meta_clientes: number | null; meta_ticket: number | null; pessimista: number; realista: number; otimista: number;
  andamento: number | null;
};
export type AreaOkr = {
  id: number; nome: string; responsavel: string | null; andamento: number | null; medidos: number;
  sem_prazo: number; sem_proximo: number;
};
export type ObjetivoOkr = { id: number; area_id: number; texto: string; prazo: string | null; andamento: number | null; medidos: number };
type Carimbo = { atualizado_em: string | null; atualizado_por: string | null };
export type ResultadoOkr = Carimbo & {
  id: number; objetivo_id: number; area_id: number; texto: string; pct: number; status: string; proximo: string | null;
  prazo: string | null; responsavel: string | null; lembrete: boolean; atrasado: boolean;
};
export type AcaoOkr = Carimbo & {
  id: number; area_id: number | null; resultado_id: number | null; texto: string; quem: string[]; status: string;
  prioridade: number | null; mes: string | null; frequencia: string | null; porque: string | null; como: string | null; quanto: string | null;
};
export type MrrOkr = Carimbo & { id: number; mes: string; valor: number; clientes: number | null };
export type TextoOkr = Carimbo & { id: number; chave: string; texto: string };
export type HistoricoOkr = {
  id: number; em: string; autor: string; acao: string; nome: string; mudancas: { campo: string; de: string; para: string }[];
};
export type DadosOkr = {
  plano: PlanoOkr; areas: AreaOkr[]; objetivos: ObjetivoOkr[]; resultados: ResultadoOkr[]; acoes: AcaoOkr[];
  mrr: MrrOkr[]; textos: TextoOkr[]; historico: HistoricoOkr[];
};

/** O plano mais recente, com tudo que a tela mostra. Nulo enquanto nada foi importado. */
export async function lerOkr(): Promise<DadosOkr | null> {
  const sql = db();
  const [plano] = await sql<PlanoOkr[]>`
    SELECT id, ano, nome, pessoas, meta_valor, meta_prazo, meta_clientes, meta_ticket, pessimista, realista, otimista, andamento
    FROM v_okr_planos ORDER BY ano DESC LIMIT 1`;
  if (!plano) return null;
  const p = plano.id;
  const [areas, objetivos, resultados, acoes, mrr, textos, historico] = await Promise.all([
    sql<AreaOkr[]>`SELECT id, nome, responsavel, andamento, medidos, sem_prazo, sem_proximo FROM v_okr_areas WHERE plano_id = ${p} ORDER BY ordem, id`,
    sql<ObjetivoOkr[]>`SELECT id, area_id, texto, prazo, andamento, medidos FROM v_okr_objetivos WHERE plano_id = ${p} ORDER BY ordem, id`,
    sql<ResultadoOkr[]>`
      SELECT id, objetivo_id, area_id, texto, pct, status, proximo, prazo, responsavel, lembrete, atrasado, atualizado_em::text, atualizado_por
      FROM v_okr_resultados WHERE plano_id = ${p} ORDER BY ordem, id`,
    sql<AcaoOkr[]>`
      SELECT id, area_id, resultado_id, texto, quem, status, prioridade, mes, frequencia, porque, como, quanto, atualizado_em::text, atualizado_por
      FROM okr_acoes WHERE plano_id = ${p} AND NOT arquivado ORDER BY (status = 'concluido'), prioridade NULLS LAST, id`,
    sql<MrrOkr[]>`SELECT id, mes, valor, clientes, atualizado_em::text, atualizado_por FROM okr_mrr WHERE plano_id = ${p} AND NOT arquivado ORDER BY mes`,
    sql<TextoOkr[]>`SELECT id, chave, texto, atualizado_em::text, atualizado_por FROM okr_textos WHERE plano_id = ${p} ORDER BY chave`,
    sql<HistoricoOkr[]>`SELECT id, em::text, autor, acao, nome, mudancas FROM okr_historico WHERE plano_id = ${p} ORDER BY em DESC, id DESC LIMIT 200`,
  ]);
  // Objetos simples: as linhas do postgres.js não passam direto para componentes do navegador.
  return JSON.parse(JSON.stringify({ plano, areas, objetivos, resultados, acoes, mrr, textos, historico }));
}

// ---------- validação ----------

type Valor = string | number | boolean | string[] | null;
type Campo = { nome: string; ler: (v: unknown) => Valor; mostrar?: (v: unknown) => string };

const texto = (max: number, obrigatorio = false) => (v: unknown) => {
  const s = String(v ?? "").trim();
  if (!s && obrigatorio) throw new ErroValidacao("Escreva o texto antes de salvar");
  if (s.length > max) throw new ErroValidacao(`O texto pode ter até ${max} caracteres`);
  return s || (obrigatorio ? s : null);
};
const data = (nome: string, obrigatorio = false) => (v: unknown) => {
  const s = String(v ?? "");
  if (!s && !obrigatorio) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) !== s) throw new ErroValidacao(`${nome}: data inválida`);
  return s;
};
const dinheiro = (nome: string, obrigatorio = true, positivo = false) => (v: unknown) => {
  const n = numeroBR(v);
  if (n === null && !obrigatorio) return null;
  if (n === null || n < 0 || n > 1e12 || (positivo && n === 0)) throw new ErroValidacao(`${nome}: escreva um valor em reais`);
  return n;
};
const inteiro = (nome: string) => (v: unknown) => {
  const n = numeroBR(v);
  if (n === null) return null;
  if (!Number.isInteger(n) || n < 0 || n > 1e8) throw new ErroValidacao(`${nome}: escreva um número inteiro`);
  return n;
};
const opcao = (nome: string, validas: readonly string[], vazio = false) => (v: unknown) => {
  const s = String(v ?? "");
  if (!s && vazio) return null;
  if (!validas.includes(s)) throw new ErroValidacao(`${nome}: opção inválida`);
  return s;
};
const id = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const mostrarData = (v: unknown) => dataBR(v as string | null);
const mostrarReais = (v: unknown) => reais(Number(v));
const STATUS = Object.keys(NOME_STATUS_OKR);
const status: Campo = { nome: "Status", ler: opcao("Status", STATUS), mostrar: (v) => NOME_STATUS_OKR[String(v)] };

const TIPOS = {
  meta: {
    tabela: "okr_planos", nome: () => "a meta de MRR",
    campos: {
      meta_valor: { nome: "Meta", ler: dinheiro("Meta", true, true), mostrar: mostrarReais },
      meta_prazo: { nome: "Prazo", ler: data("Prazo", true), mostrar: mostrarData },
      meta_clientes: { nome: "Clientes necessários", ler: inteiro("Clientes necessários") },
      meta_ticket: { nome: "Valor médio por cliente", ler: dinheiro("Valor médio", false), mostrar: mostrarReais },
      pessimista: { nome: "Dezembro, pessimista", ler: dinheiro("Pessimista", true, true), mostrar: mostrarReais },
      realista: { nome: "Dezembro, realista", ler: dinheiro("Realista", true, true), mostrar: mostrarReais },
      otimista: { nome: "Dezembro, otimista", ler: dinheiro("Otimista", true, true), mostrar: mostrarReais },
    },
  },
  objetivo: {
    tabela: "okr_objetivos", nome: (r: Linha) => `o objetivo “${r.texto}”`,
    campos: { texto: { nome: "Objetivo", ler: texto(1000, true) }, prazo: { nome: "Prazo", ler: data("Prazo"), mostrar: mostrarData } },
  },
  resultado: {
    tabela: "okr_resultados", nome: (r: Linha) => `o resultado-chave “${r.texto}”`,
    campos: {
      texto: { nome: "Resultado-chave", ler: texto(1000, true) },
      pct: {
        nome: "Quanto já foi feito",
        ler: (v: unknown) => {
          const n = Number(v ?? 0);
          if (!Number.isInteger(n) || n < 0 || n > 100) throw new ErroValidacao("O percentual vai de 0 a 100");
          return n;
        },
        mostrar: (v: unknown) => `${v}%`,
      },
      status,
      proximo: { nome: "Próximo passo", ler: texto(1000) },
      prazo: { nome: "Prazo", ler: data("Prazo"), mostrar: mostrarData },
      responsavel: { nome: "Responsável", ler: texto(100) },
    },
  },
  acao: {
    tabela: "okr_acoes", nome: (r: Linha) => `a ação “${r.texto}”`,
    campos: {
      texto: { nome: "Ação", ler: texto(1000, true) },
      area_id: { nome: "Área", ler: id },
      resultado_id: { nome: "Resultado-chave ligado", ler: id },
      quem: {
        nome: "Quem",
        ler: (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, 100)).filter(Boolean).slice(0, 20) : []),
        mostrar: (v: unknown) => (v as string[]).join(", "),
      },
      status,
      prioridade: {
        nome: "Prioridade",
        ler: (v: unknown) => { const s = opcao("Prioridade", ["1", "2", "3"], true)(v); return s === null ? null : Number(s); },
        mostrar: (v: unknown) => PRIORIDADES_OKR[Number(v)],
      },
      mes: { nome: "Mês", ler: (v: unknown) => mesValido(v, true), mostrar: (v: unknown) => mesCurto(v as string) },
      frequencia: { nome: "Frequência", ler: opcao("Frequência", FREQUENCIAS_OKR, true) },
      porque: { nome: "Por quê", ler: texto(2000) },
      como: { nome: "Como", ler: texto(2000) },
      quanto: { nome: "Quanto custa", ler: texto(200) },
    },
  },
  mrr: {
    tabela: "okr_mrr", nome: (r: Linha) => `o MRR de ${mesCurto(r.mes as string)}`,
    campos: {
      valor: { nome: "MRR", ler: dinheiro("MRR"), mostrar: mostrarReais },
      clientes: { nome: "Clientes ativos", ler: inteiro("Clientes ativos") },
    },
  },
  texto: {
    tabela: "okr_textos", nome: (r: Linha) => NOME_TEXTO_OKR[r.chave as string] ?? "o texto",
    campos: { texto: { nome: "Texto", ler: (v: unknown) => texto(5000)(v) ?? "" } },
  },
} satisfies Record<string, { tabela: string; nome: (r: Linha) => string; campos: Record<string, Campo> }>;

type Linha = Record<string, unknown>;
export type TipoOkr = keyof typeof TIPOS;
const CARIMBADOS = new Set<TipoOkr>(["resultado", "acao", "mrr", "texto"]);
const RETIRAVEIS = new Set<TipoOkr>(["objetivo", "resultado", "acao"]);

function mesValido(v: unknown, vazio = false) {
  const s = String(v ?? "");
  if (!s && vazio) return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) throw new ErroValidacao("Mês inválido");
  return s;
}
const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

type Sql = ReturnType<typeof db>;

/** Confere que o registro é do plano atual e trava a linha até o fim da transação. */
async function buscar(sql: Sql, tipo: TipoOkr, registro: number, plano: number): Promise<Linha | null> {
  if (!Number.isInteger(registro)) return null;
  const daqui =
    tipo === "meta" ? sql`t.id = ${plano}`
    : tipo === "objetivo" ? sql`t.area_id IN (SELECT id FROM okr_areas WHERE plano_id = ${plano})`
    : tipo === "resultado" ? sql`t.objetivo_id IN (SELECT o.id FROM okr_objetivos o JOIN okr_areas a ON a.id = o.area_id WHERE a.plano_id = ${plano})`
    : sql`t.plano_id = ${plano}`;
  const [r] = await sql<Linha[]>`SELECT t.* FROM ${sql(TIPOS[tipo].tabela)} t WHERE t.id = ${registro} AND ${daqui} FOR UPDATE`;
  return r ?? null;
}

async function planoAtual(sql: Sql) {
  const [p] = await sql<{ id: number; ano: number }[]>`SELECT id, ano FROM okr_planos ORDER BY ano DESC LIMIT 1`;
  if (!p) throw new ErroValidacao("Nenhum planejamento foi importado ainda");
  return p;
}

/** Onde o registro novo entra. A chave (mês, texto da base) vem no pedido. */
async function origem(sql: Sql, tipo: TipoOkr, plano: { id: number; ano: number }, pedido: Linha): Promise<Linha> {
  if (tipo === "objetivo") {
    const [a] = await sql`SELECT id FROM okr_areas WHERE id = ${Number(pedido.area_id) || 0} AND plano_id = ${plano.id}`;
    if (!a) throw new ErroValidacao("Área não encontrada");
    return { area_id: a.id, ordem: 1000 };
  }
  if (tipo === "resultado") {
    const o = await buscar(sql, "objetivo", Number(pedido.objetivo_id), plano.id);
    if (!o || o.arquivado) throw new ErroValidacao("Objetivo não encontrado");
    return { objetivo_id: o.id as number, ordem: 1000 };
  }
  if (tipo === "mrr") {
    const mes = mesValido(pedido.mes)!;
    if (!mesesDoPlano(plano.ano).includes(mes)) throw new ErroValidacao("Este mês está fora do planejamento");
    return { plano_id: plano.id, mes };
  }
  if (tipo === "texto") {
    const chave = String(pedido.chave ?? "");
    if (!(chave in NOME_TEXTO_OKR)) throw new ErroValidacao("Texto não encontrado");
    return { plano_id: plano.id, chave };
  }
  return { plano_id: plano.id };
}

async function conferirLigacoes(sql: Sql, tipo: TipoOkr, muda: Linha, plano: number) {
  if (tipo !== "acao") return;
  if (muda.area_id != null) {
    const [a] = await sql`SELECT 1 FROM okr_areas WHERE id = ${Number(muda.area_id) || 0} AND plano_id = ${plano}`;
    if (!a) throw new ErroValidacao("Área não encontrada");
  }
  if (muda.resultado_id != null && !(await buscar(sql, "resultado", Number(muda.resultado_id), plano))) {
    throw new ErroValidacao("Resultado-chave não encontrado");
  }
}

async function mudancasLegiveis(sql: Sql, tipo: TipoOkr, antes: Linha | null, muda: Linha) {
  const campos = TIPOS[tipo].campos as Record<string, Campo>;
  const mostrar = async (k: string, v: unknown): Promise<string> => {
    if (v === null || v === undefined || v === "") return "";
    if (k === "area_id") return (await sql`SELECT nome FROM okr_areas WHERE id = ${v as number}`)[0]?.nome ?? "";
    if (k === "resultado_id") return (await sql`SELECT texto FROM okr_resultados WHERE id = ${v as number}`)[0]?.texto ?? "";
    return campos[k].mostrar?.(v) ?? String(v);
  };
  const lista = [];
  for (const k of Object.keys(muda)) {
    if (!campos[k] || (!antes && k === "texto")) continue;
    const de = antes ? await mostrar(k, antes[k]) : "";
    const para = await mostrar(k, muda[k]);
    if (de !== para) lista.push({ campo: campos[k].nome, de, para });
  }
  return lista;
}

/**
 * Cria ou atualiza um registro e escreve o histórico na mesma transação.
 * Só os campos enviados mudam, então dois sócios podem mexer em campos diferentes ao mesmo tempo.
 * Devolve o id do histórico (para desfazer) ou nulo quando nada mudou.
 */
export async function salvarOkr(tipo: TipoOkr, registro: number | null, pedido: Linha, autor: string): Promise<number | null> {
  if (!Object.hasOwn(TIPOS, tipo)) throw new ErroValidacao("Tipo inválido");
  const t = TIPOS[tipo];
  const campos = t.campos as Record<string, Campo>;
  return db().begin(async (tx) => {
    const sql = tx as unknown as Sql;
    const plano = await planoAtual(sql);
    let atual: Linha | null = null;
    let base: Linha = {};
    if (tipo === "meta") atual = await buscar(sql, tipo, plano.id, plano.id);
    else if (registro !== null) {
      atual = await buscar(sql, tipo, registro, plano.id);
      if (!atual) throw new ErroValidacao("Este item não existe mais. Recarregue a página");
    } else {
      base = await origem(sql, tipo, plano, pedido);
      // MRR do mês e textos da base têm um registro só: quem salva de novo atualiza.
      if (tipo === "mrr") [atual = null] = await sql<Linha[]>`SELECT * FROM okr_mrr WHERE plano_id = ${plano.id} AND mes = ${base.mes as string} FOR UPDATE`;
      if (tipo === "texto") [atual = null] = await sql<Linha[]>`SELECT * FROM okr_textos WHERE plano_id = ${plano.id} AND chave = ${base.chave as string} FOR UPDATE`;
    }
    const muda: Linha = {};
    for (const [k, c] of Object.entries(campos)) {
      if (!(k in pedido)) {
        if (!atual && ["texto", "valor"].includes(k)) c.ler(undefined); // obrigatório ao criar
        continue;
      }
      const v = c.ler(pedido[k]);
      if (!atual || !igual(atual[k], v)) muda[k] = v;
    }
    if (tipo === "resultado" && atual?.lembrete) muda.lembrete = false; // ao salvar, vira um resultado de verdade
    if (tipo === "mrr" && atual?.arquivado) muda.arquivado = false;
    if (atual && !Object.keys(muda).length) return null;
    await conferirLigacoes(sql, tipo, muda, plano.id);
    const carimbo = CARIMBADOS.has(tipo) ? { atualizado_em: new Date(), atualizado_por: autor } : {};
    const antes = atual ? Object.fromEntries(Object.keys(muda).map((k) => [k, atual![k] ?? null])) : null;
    let linha: Linha;
    if (atual) [linha] = await sql<Linha[]>`UPDATE ${sql(t.tabela)} SET ${sql({ ...muda, ...carimbo } as never)} WHERE id = ${atual.id as number} RETURNING *`;
    else [linha] = await sql<Linha[]>`INSERT INTO ${sql(t.tabela)} ${sql({ ...base, ...muda, ...carimbo } as never)} RETURNING *`;
    const [h] = await sql<{ id: number }[]>`INSERT INTO okr_historico ${sql({
      plano_id: plano.id, autor, acao: atual ? "atualizou" : "criou", tipo, registro_id: linha.id as number, nome: t.nome(linha),
      mudancas: sql.json(await mudancasLegiveis(sql, tipo, antes, muda)), antes: sql.json((antes ?? null) as never),
    } as never)} RETURNING id`;
    return h.id;
  }) as Promise<number | null>;
}

/** Tira da tela sem apagar: fica no banco e dá para desfazer. */
export async function retirarOkr(tipo: TipoOkr, registro: number, autor: string): Promise<number> {
  if (!RETIRAVEIS.has(tipo)) throw new ErroValidacao("Este item não pode ser retirado");
  return db().begin(async (tx) => {
    const sql = tx as unknown as Sql;
    const plano = await planoAtual(sql);
    const atual = await buscar(sql, tipo, registro, plano.id);
    if (!atual || atual.arquivado) throw new ErroValidacao("Este item não existe mais. Recarregue a página");
    await sql`UPDATE ${sql(TIPOS[tipo].tabela)} SET arquivado = true WHERE id = ${registro}`;
    const [h] = await sql<{ id: number }[]>`INSERT INTO okr_historico ${sql({
      plano_id: plano.id, autor, acao: "retirou", tipo, registro_id: registro, nome: TIPOS[tipo].nome(atual), antes: sql.json({ arquivado: false }),
    } as never)} RETURNING id`;
    return h.id;
  }) as Promise<number>;
}

/** Volta os valores de antes. Só vale para a última mudança daquele item, para não apagar o que outro sócio fez depois. */
export async function desfazerOkr(historico: number, autor: string) {
  await db().begin(async (tx) => {
    const sql = tx as unknown as Sql;
    const plano = await planoAtual(sql);
    const [h] = await sql<{ id: number; tipo: TipoOkr; registro_id: number; antes: Linha | null; nome: string; acao: string; desfeito: boolean }[]>`
      SELECT id, tipo, registro_id, antes, nome, acao, desfeito FROM okr_historico WHERE id = ${historico} AND plano_id = ${plano.id} FOR UPDATE`;
    if (!h || h.desfeito || !["criou", "atualizou", "retirou"].includes(h.acao)) throw new ErroValidacao("Esta mudança não pode ser desfeita");
    const linha = await buscar(sql, h.tipo, h.registro_id, plano.id);
    const [{ depois }] = await sql<{ depois: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM okr_historico WHERE plano_id = ${plano.id} AND tipo = ${h.tipo} AND registro_id = ${h.registro_id} AND id > ${h.id}) AS depois`;
    if (!linha || depois) throw new ErroValidacao("Este item já mudou de novo, então não dá mais para desfazer");
    const tabela = TIPOS[h.tipo].tabela;
    const carimbo = CARIMBADOS.has(h.tipo) ? { atualizado_em: new Date(), atualizado_por: autor } : {};
    const volta = h.antes ?? (h.tipo === "texto" ? { texto: "" } : { arquivado: true });
    await sql`UPDATE ${sql(tabela)} SET ${sql({ ...volta, ...carimbo } as never)} WHERE id = ${h.registro_id}`;
    await sql`UPDATE okr_historico SET desfeito = true WHERE id = ${h.id}`;
    await sql`INSERT INTO okr_historico ${sql({ plano_id: plano.id, autor, acao: "desfez", tipo: h.tipo, registro_id: h.registro_id, nome: h.nome } as never)}`;
  });
}

// ---------- importação (só admin) ----------

const lista = (v: unknown): Linha[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object").slice(0, 2000) : []);
const objeto = (v: unknown): Linha => (v && typeof v === "object" && !Array.isArray(v) ? (v as Linha) : {});

/** Cria o planejamento a partir do "Copiar tudo (JSON)" da página Planejamento OKR. Só funciona uma vez por ano de plano. */
export async function importarOkr(bruto: string, autor: string) {
  let d: Linha;
  try {
    d = objeto(JSON.parse(bruto));
  } catch {
    throw new ErroValidacao("Não reconheci os dados. Na página do planejamento, abra Histórico, clique em “Copiar tudo (JSON)” e cole aqui");
  }
  const p = objeto(d.plano), m = objeto(p.meta), c = objeto(p.cenarios);
  if (!p.nome || !m.prazo) throw new ErroValidacao("Faltam o nome do planejamento ou a meta de MRR nos dados colados");
  const C = TIPOS.meta.campos, R = TIPOS.resultado.campos, A = TIPOS.acao.campos;
  const prazoMeta = C.meta_prazo.ler(m.prazo)!;
  const ano = Number(/\b(20\d\d)\b/.exec(String(p.nome))?.[1] ?? prazoMeta.slice(0, 4));
  const st = (v: unknown) => (typeof v === "number" ? STATUS[v] : String(v ?? "")) || "nao_comecou";
  const autorDe = (x: Linha) => (x.em ? { atualizado_em: new Date(Number(x.em)), atualizado_por: String(x.autor ?? "Página do planejamento").slice(0, 100) } : {});

  await db().begin(async (tx) => {
    const sql = tx as unknown as Sql;
    await sql`SELECT pg_advisory_xact_lock(280012)`;
    const [existe] = await sql`SELECT 1 FROM okr_planos WHERE ano = ${ano}`;
    if (existe) throw new ErroValidacao(`O planejamento de ${ano} já foi importado`);
    const inserir = async (tabela: string, linha: Linha) =>
      (await sql<{ id: number }[]>`INSERT INTO ${sql(tabela)} ${sql(linha as never)} RETURNING id`)[0].id;
    const plano = await inserir("okr_planos", {
      ano, nome: texto(200, true)(p.nome), pessoas: A.quem.ler(p.pessoas),
      meta_valor: C.meta_valor.ler(m.valor), meta_prazo: prazoMeta, meta_clientes: C.meta_clientes.ler(m.clientes), meta_ticket: C.meta_ticket.ler(m.ticket),
      pessimista: C.pessimista.ler(c.pessimista), realista: C.realista.ler(c.realista), otimista: C.otimista.ler(c.otimista),
    });
    // De: id na página -> para: id no banco. Item cujo "pai" não veio é ignorado, e o total importado aparece no histórico.
    const areas = new Map<unknown, number>(), objetivos = new Map<unknown, number>(), resultados = new Map<unknown, number>();
    const porOrdem = (l: Linha[]) => [...l].sort((a, b) => Number(a.ordem ?? 0) - Number(b.ordem ?? 0));
    let n = 0;
    for (const a of porOrdem(lista(d.areas))) {
      areas.set(a.id, await inserir("okr_areas", { plano_id: plano, nome: texto(200, true)(a.nome), responsavel: texto(100)(a.responsavel), ordem: ++n }));
    }
    for (const o of porOrdem(lista(d.objetivos))) {
      const area = areas.get(o.area);
      if (area) objetivos.set(o.id, await inserir("okr_objetivos", { area_id: area, texto: R.texto.ler(o.texto), prazo: R.prazo.ler(o.prazo), ordem: ++n, arquivado: o.arquivado === true }));
    }
    for (const r of porOrdem(lista(d.resultados))) {
      const obj = objetivos.get(r.objetivo);
      if (!obj) continue;
      resultados.set(r.id, await inserir("okr_resultados", {
        objetivo_id: obj, texto: R.texto.ler(r.texto), pct: R.pct.ler(r.pct), status: R.status.ler(st(r.status)), proximo: R.proximo.ler(r.proximo),
        prazo: R.prazo.ler(r.prazo), responsavel: R.responsavel.ler(r.responsavel), lembrete: r.definir === true, ordem: ++n, arquivado: r.arquivado === true, ...autorDe(r),
      }));
    }
    for (const a of lista(d.acoes)) {
      await inserir("okr_acoes", {
        plano_id: plano, area_id: areas.get(a.area) ?? null, resultado_id: resultados.get(a.resultado) ?? null, texto: A.texto.ler(a.texto),
        quem: A.quem.ler(a.quem), status: A.status.ler(st(a.status)), prioridade: A.prioridade.ler(a.prioridade), mes: A.mes.ler(a.mes),
        frequencia: A.frequencia.ler(a.frequencia), porque: A.porque.ler(a.porque), como: A.como.ler(a.como), quanto: A.quanto.ler(a.quanto),
        arquivado: a.arquivado === true, ...autorDe(a),
      });
    }
    for (const r of lista(d.mrr)) {
      const mes = mesValido(r.id);
      if (!mesesDoPlano(ano).includes(mes!)) continue;
      await inserir("okr_mrr", { plano_id: plano, mes, valor: TIPOS.mrr.campos.valor.ler(r.valor), clientes: TIPOS.mrr.campos.clientes.ler(r.clientes), ...autorDe(r) });
    }
    for (const x of lista(d.textos)) {
      if (String(x.id) in NOME_TEXTO_OKR && x.texto) await inserir("okr_textos", { plano_id: plano, chave: String(x.id), texto: TIPOS.texto.campos.texto.ler(x.texto), ...autorDe(x) });
    }
    await inserir("okr_historico", {
      plano_id: plano, autor, acao: "importou", tipo: "plano", registro_id: plano,
      nome: `o planejamento, com ${areas.size} áreas, ${objetivos.size} objetivos e ${resultados.size} resultados-chave`,
    });
  });
}

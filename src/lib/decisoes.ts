// Decisões estratégicas do board (09/12, Rafael). Os sócios mandam uma pergunta ("Stripe ou Asaas?") com os
// materiais deles; o orquestrador na VPS roda o loop de decisão (codex-agente revisao/decidir.py: analistas de
// empresas diferentes, checador e juiz) e devolve o parecer. Pedido pela tela Decisões ou por "decidir:" no grupo
// dos sócios no WhatsApp; quando o parecer fica pronto, o grupo recebe a recomendação e o link.
import { db } from "./db";
import { ErroValidacao, prepararAnexos, type AnexoPronto, type ArquivoEnviado } from "./dados";

export const LIMITE_POR_DIA = 20;
export const MAX_PERGUNTA = 2000;
export const MAX_CONTEXTO = 40000;
/** Análise parada há mais que isso (orquestrador caiu no meio): volta para a fila. */
const MINUTOS_TRAVADA = 40;

export type StatusDecisao = "na_fila" | "analisando" | "pronta" | "falhou";
export const NOME_STATUS_DECISAO: Record<StatusDecisao, { nome: string; cor: string }> = {
  na_fila: { nome: "Na fila", cor: "mute" },
  analisando: { nome: "Analisando", cor: "warn" },
  pronta: { nome: "Parecer pronto", cor: "done" },
  falhou: { nome: "Falhou", cor: "late" },
};

export type Decisao = {
  id: number;
  pergunta: string;
  contexto: string;
  pesquisar: boolean;
  status: StatusDecisao;
  origem: "painel" | "whatsapp";
  pedida_por: string;
  parecer: string | null;
  recomendacao: string | null;
  custo_usd: string | null;
  erro: string | null;
  criada_em: string;
  iniciada_em: string | null;
  concluida_em: string | null;
};
export type AnexoDecisao = { id: number; nome: string; tipo: string; tamanho: number };

export const baseUrl = () => (process.env.APP_URL || "https://roadmap.useady.com.br").replace(/\/$/, "");

type Pedido = {
  pergunta: string;
  contexto?: string;
  pesquisar?: boolean;
  pedidaPor: string;
  origem?: "painel" | "whatsapp";
  grupoId?: string | null;
  msgId?: string | null;
};

/** Grava o pedido na fila. Arquivos do formulário passam pela mesma validação dos anexos das tarefas. */
export async function pedirDecisao(p: Pedido, arquivos: ArquivoEnviado[] = [], prontos: AnexoPronto[] = []) {
  const pergunta = (p.pergunta ?? "").trim();
  const contexto = (p.contexto ?? "").trim();
  if (pergunta.length < 10) throw new ErroValidacao("Escreva a pergunta da decisão (pelo menos 10 caracteres)");
  if (pergunta.length > MAX_PERGUNTA) throw new ErroValidacao(`A pergunta passa de ${MAX_PERGUNTA} caracteres; o resto vai no campo de materiais`);
  if (contexto.length > MAX_CONTEXTO) throw new ErroValidacao(`Os materiais em texto passam de ${MAX_CONTEXTO} caracteres; mande o resto como PDF`);
  const sql = db();
  const n = await pedidasHoje();
  if (n >= LIMITE_POR_DIA) throw new ErroValidacao(`Limite de ${LIMITE_POR_DIA} decisões por dia atingido. Tente amanhã.`);
  const anexos = [...prontos, ...(arquivos.length ? await prepararAnexos(arquivos) : [])];
  return sql.begin(async (tx) => {
    const [d] = await tx<{ id: number }[]>`
      INSERT INTO decisoes (pergunta, contexto, pesquisar, origem, pedida_por, grupo_id, msg_id)
      VALUES (${pergunta}, ${contexto}, ${!!p.pesquisar}, ${p.origem ?? "painel"}, ${p.pedidaPor.slice(0, 80)},
              ${p.grupoId ?? null}, ${p.msgId ?? null})
      RETURNING id`;
    for (const a of anexos) {
      await tx`INSERT INTO decisao_anexos (decisao_id, nome, tipo, tamanho, dados)
               VALUES (${d.id}, ${a.nome}, ${a.tipo}, ${a.dados.length}, ${a.dados})`;
    }
    return d.id;
  });
}

/** Decisões pedidas hoje (dia de São Paulo), pela tela e pelo WhatsApp juntas. Conta para o limite diário. */
export async function pedidasHoje() {
  const [{ n }] = await db()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM decisoes
    WHERE criada_em >= (now() AT TIME ZONE 'America/Sao_Paulo')::date AT TIME ZONE 'America/Sao_Paulo'`;
  return n;
}

/** "faltam 18 de 20 hoje" (ou "acabaram as 20 de hoje"). */
export function textoRestantes(usadas: number) {
  const faltam = Math.max(0, LIMITE_POR_DIA - usadas);
  if (!faltam) return `acabaram as ${LIMITE_POR_DIA} de hoje; amanhã zera`;
  return `${faltam === 1 ? "falta 1" : `faltam ${faltam}`} de ${LIMITE_POR_DIA} hoje`;
}

export async function listarDecisoes(limite = 50) {
  return db()<Omit<Decisao, "parecer" | "contexto">[]>`
    SELECT id, pergunta, pesquisar, status, origem, pedida_por, recomendacao, custo_usd, erro,
           criada_em, iniciada_em, concluida_em
    FROM decisoes ORDER BY id DESC LIMIT ${limite}`;
}

export async function buscarDecisao(id: number) {
  const sql = db();
  const [d] = await sql<Decisao[]>`SELECT * FROM decisoes WHERE id = ${id}`;
  if (!d) return null;
  const anexos = await sql<AnexoDecisao[]>`
    SELECT id, nome, tipo, tamanho FROM decisao_anexos WHERE decisao_id = ${id} ORDER BY id`;
  return { ...d, anexos };
}

export async function buscarAnexoDecisao(id: number) {
  const [a] = await db()<{ nome: string; tipo: string; dados: Buffer }[]>`
    SELECT nome, tipo, dados FROM decisao_anexos WHERE id = ${id}`;
  return a ?? null;
}

// ---------- orquestrador (API dos agentes) ----------

/** Pedidos esperando análise (e análises travadas há muito tempo), mais antigos primeiro. */
export async function filaDecisoes() {
  const sql = db();
  const lista = await sql<{ id: number; pergunta: string; contexto: string; pesquisar: boolean }[]>`
    SELECT id, pergunta, contexto, pesquisar FROM decisoes
    WHERE status = 'na_fila'
       OR (status = 'analisando' AND iniciada_em < now() - make_interval(mins => ${MINUTOS_TRAVADA}))
    ORDER BY id LIMIT 5`;
  if (!lista.length) return [];
  const anexos = await sql<(AnexoDecisao & { decisao_id: number })[]>`
    SELECT id, decisao_id, nome, tipo, tamanho FROM decisao_anexos
    WHERE decisao_id IN ${sql(lista.map((d) => d.id))} ORDER BY id`;
  return lista.map((d) => ({
    ...d,
    anexos: anexos
      .filter((a) => a.decisao_id === d.id)
      .map(({ id, nome, tipo, tamanho }) => ({ id, nome, tipo, tamanho, url: `/api/agentes/decisoes/anexos/${id}` })),
  }));
}

/** Marca como "analisando" só se ainda estiver livre (dois orquestradores não pegam a mesma). */
export async function iniciarDecisao(id: number) {
  const [d] = await db()<{ id: number }[]>`
    UPDATE decisoes SET status = 'analisando', iniciada_em = now(), erro = NULL
    WHERE id = ${id} AND (status = 'na_fila'
      OR (status = 'analisando' AND iniciada_em < now() - make_interval(mins => ${MINUTOS_TRAVADA})))
    RETURNING id`;
  return !!d;
}

export async function concluirDecisao(id: number, r: { parecer?: unknown; recomendacao?: unknown; custo_usd?: unknown; erro?: unknown }) {
  const parecer = typeof r.parecer === "string" ? r.parecer.slice(0, 100000) : "";
  const erro = typeof r.erro === "string" ? r.erro.slice(0, 2000) : "";
  if (!parecer && !erro) throw new ErroValidacao("Mande parecer ou erro");
  const recomendacao = typeof r.recomendacao === "string" ? r.recomendacao.slice(0, 600) : null;
  const custo = r.custo_usd == null ? null : String(r.custo_usd).slice(0, 20);
  const [d] = await db()<{ id: number }[]>`
    UPDATE decisoes SET status = ${parecer ? "pronta" : "falhou"}, parecer = ${parecer || null},
      recomendacao = ${recomendacao}, custo_usd = ${custo}, erro = ${erro || null}, concluida_em = now(),
      aviso_whatsapp = CASE WHEN origem = 'whatsapp' AND grupo_id IS NOT NULL THEN 'pendente' ELSE NULL END
    WHERE id = ${id} AND status = 'analisando'
    RETURNING id`;
  if (!d) throw new ErroValidacao("Decisão não está em análise");
  return { ok: true };
}

// ---------- WhatsApp (grupo dos sócios) ----------

const GATILHO = /^\s*decidir(\s+com\s+pesquisa)?\s*:/i;

/** "decidir: pergunta" (primeira linha) + o resto da mensagem como material. "decidir com pesquisa:" busca na internet. */
export function lerComandoDecidir(texto: string) {
  const m = GATILHO.exec(texto ?? "");
  if (!m) return null;
  const resto = texto.slice(m[0].length).trim();
  const [primeira, ...outras] = resto.split("\n");
  return { pergunta: primeira.trim(), contexto: outras.join("\n").trim(), pesquisar: !!m[1] };
}

export const ehComandoDecidir = (texto: string) => GATILHO.test(texto ?? "");

const AJUDA_DECIDIR =
  "🧭 Para pedir um parecer: escreva *decidir:* e a pergunta na primeira linha. Nas linhas de baixo, os dados que vocês já têm. " +
  "Pode mandar como legenda de uma foto ou de um PDF. Para buscar dados na internet também, use *decidir com pesquisa:*.";

type MidiaDecisao = { mime: string; base64: string; nome?: string } | null;

/** Pedido vindo do grupo dos sócios. Devolve o texto da resposta no grupo. */
export async function receberDecisaoWhatsApp(m: {
  grupoId: string;
  texto: string;
  autor: string;
  msgId: string | null;
  arquivo: MidiaDecisao;
}) {
  const sql = db();
  const [c] = await sql<{ g: string | null }[]>`SELECT reunioes_grupo_id AS g FROM whatsapp WHERE id = 1`;
  if (!c?.g || m.grupoId !== c.g) return { resposta: null };
  const cmd = lerComandoDecidir(m.texto);
  if (!cmd) return { resposta: null };
  if (cmd.pergunta.length < 10) return { resposta: AJUDA_DECIDIR };
  const prontos: AnexoPronto[] = [];
  const tipoArq = m.arquivo?.mime.split(";")[0].trim() ?? "";
  if (m.arquivo && ["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(tipoArq)) {
    const tipo = tipoArq;
    const ext = tipo === "application/pdf" ? "pdf" : tipo === "image/png" ? "png" : tipo === "image/webp" ? "webp" : "jpg";
    prontos.push({ nome: (m.arquivo.nome || `whatsapp.${ext}`).slice(-120), tipo, dados: Buffer.from(m.arquivo.base64, "base64") });
  }
  try {
    const id = await pedirDecisao(
      { ...cmd, pedidaPor: m.autor || "WhatsApp", origem: "whatsapp", grupoId: m.grupoId, msgId: m.msgId },
      [],
      prontos,
    );
    return {
      resposta:
        `🧭 Recebi: "${cmd.pergunta.slice(0, 160)}"${prontos.length ? " (com o arquivo)" : ""}. ` +
        `Três análises independentes + checagem; o parecer chega aqui em uns 5 minutos ` +
        `(${textoRestantes(await pedidasHoje())}).\n${baseUrl()}/app/decisoes/${id}`,
    };
  } catch (e) {
    if (e instanceof ErroValidacao) return { resposta: `🧭 Não deu para pedir: ${e.message}` };
    throw e;
  }
}

/** Próximo parecer pronto (ou falha) para avisar no grupo. */
export async function proximoAvisoDecisao() {
  const [d] = await db()<{ id: number; grupo_id: string; msg_id: string | null; status: StatusDecisao; pergunta: string; recomendacao: string | null }[]>`
    SELECT id, grupo_id, msg_id, status, pergunta, recomendacao FROM decisoes
    WHERE aviso_whatsapp = 'pendente' ORDER BY concluida_em LIMIT 1`;
  if (!d) return null;
  const link = `${baseUrl()}/app/decisoes/${d.id}`;
  const texto =
    d.status === "pronta"
      ? `🧭 *Parecer pronto:* ${d.pergunta.slice(0, 160)}\n\n${limparMarkdown(d.recomendacao ?? "")}\n\nParecer completo: ${link}`
      : `🧭 Não consegui terminar a análise de "${d.pergunta.slice(0, 160)}". Dá para pedir de novo pela tela: ${link}`;
  return { id: d.id, grupoId: d.grupo_id, msgId: d.msg_id, texto };
}

export async function marcarAvisoDecisao(id: number, ok: boolean) {
  await db()`UPDATE decisoes SET aviso_whatsapp = ${ok ? "enviado" : "falhou"} WHERE id = ${id}`;
}

/** Negrito do Markdown (**x**) vira o do WhatsApp (*x*). */
function limparMarkdown(s: string) {
  return s.replace(/\*\*(.+?)\*\*/g, "*$1*").replace(/^#+\s*/gm, "").trim().slice(0, 700);
}

/** Pedir de novo uma decisão que falhou (mesma pergunta e materiais). */
export async function repetirDecisao(id: number) {
  const [d] = await db()<{ id: number }[]>`
    UPDATE decisoes SET status = 'na_fila', erro = NULL, iniciada_em = NULL, concluida_em = NULL, aviso_whatsapp = NULL
    WHERE id = ${id} AND status = 'falhou' RETURNING id`;
  if (!d) throw new ErroValidacao("Só dá para repetir uma decisão que falhou");
}

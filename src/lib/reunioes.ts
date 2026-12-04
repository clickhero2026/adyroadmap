// Anotações do Gemini da semanal dos sócios no grupo de WhatsApp.
// Um Google Apps Script na conta do Rafael acha o documento novo no Drive e manda o texto para /api/reunioes.
// O worker do WhatsApp (scripts/whatsapp.mjs) chama proximoPasso() a cada minuto: aqui a IA faz o resumo
// e, quando a reunião está liberada para envio, devolve a mensagem pronta (resumo + link do documento).
import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "./db";
import { ErroValidacao } from "./dados";
import { dataBR, hojeSP } from "./rotulos";
import { semAcento } from "./demandas";

export type StatusReuniao = "recebida" | "pendente" | "enviada" | "falhou";
export type Reuniao = {
  id: number;
  quando: string;
  titulo: string;
  link: string;
  resumo: string | null;
  tentativas_resumo: number;
  status: StatusReuniao;
  enviada_em: string | null;
  erro: string | null;
};
export type ConfigReunioes = { grupo_id: string | null; grupo_nome: string | null; ativo: boolean; filtro: string };

/** Depois de tantas falhas da IA, manda só com o link (melhor chegar sem resumo do que não chegar). */
export const MAX_TENTATIVAS_RESUMO = 3;
const MAX_TEXTO = 400_000;
const MAX_TEXTO_IA = 80_000;
const MAX_RESUMO = 3_500;

// ---------- token do Apps Script ----------

/** Token que o Apps Script manda em Authorization: Bearer. Vem do SESSION_SECRET; aparece pronto no script da tela. */
export function tokenReunioes() {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "").update("reunioes-google").digest("hex");
}

export function tokenReunioesValido(req: Request) {
  if (!process.env.SESSION_SECRET) return false;
  const recebido = Buffer.from((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  const esperado = Buffer.from(tokenReunioes());
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

// ---------- configuração ----------

export async function configReunioes(): Promise<ConfigReunioes> {
  const [c] = await db()<{ g: string | null; n: string | null; a: boolean; f: string }[]>`
    SELECT reunioes_grupo_id AS g, reunioes_grupo_nome AS n, reunioes_ativo AS a, reunioes_filtro AS f FROM whatsapp WHERE id = 1`;
  return { grupo_id: c?.g ?? null, grupo_nome: c?.n ?? null, ativo: !!c?.a, filtro: c?.f ?? "Semanal" };
}

export async function salvarConfigReunioes(d: { grupo_id: string; ativo: boolean; filtro: string }) {
  const sql = db();
  const [w] = await sql<{ grupos: { id: string; nome: string }[] }[]>`SELECT grupos FROM whatsapp WHERE id = 1`;
  const grupo = (w?.grupos ?? []).find((g) => g.id === d.grupo_id) ?? null;
  if (d.ativo && !grupo) throw new ErroValidacao("Escolha o grupo dos sócios");
  const filtro = d.filtro.trim().slice(0, 100);
  if (!filtro) throw new ErroValidacao("Diga uma palavra do nome da reunião (ex.: Semanal)");
  await sql`UPDATE whatsapp SET reunioes_grupo_id = ${grupo?.id ?? null}, reunioes_grupo_nome = ${grupo?.nome ?? null},
    reunioes_ativo = ${d.ativo}, reunioes_filtro = ${filtro}, atualizado_em = now() WHERE id = 1`;
}

const confere = (titulo: string, filtro: string) => semAcento(titulo.toLowerCase()).includes(semAcento(filtro.toLowerCase()));

// ---------- recebimento (Apps Script) ----------

export type ReuniaoRecebida = { docId: string; titulo: string; link: string; texto: string };

/**
 * Guarda as anotações. Com o envio automático ligado, já fica liberada para o grupo; desligado, só aparece na tela
 * (dá para mandar com o botão). O mesmo documento nunca entra duas vezes.
 */
export async function receberReuniao(r: ReuniaoRecebida) {
  const docId = String(r.docId ?? "").trim();
  const titulo = String(r.titulo ?? "").trim().slice(0, 300);
  const link = String(r.link ?? "").trim();
  const texto = String(r.texto ?? "").trim();
  if (!/^[\w-]{10,200}$/.test(docId)) throw new ErroValidacao("docId inválido");
  if (!titulo) throw new ErroValidacao("titulo vazio");
  if (!/^https:\/\/(docs|drive)\.google\.com\//.test(link)) throw new ErroValidacao("link precisa ser do Google Docs");
  if (!texto) throw new ErroValidacao("texto vazio");
  if (texto.length > MAX_TEXTO) throw new ErroValidacao("texto grande demais");

  const cfg = await configReunioes();
  if (!confere(titulo, cfg.filtro)) return { ignorada: true as const };
  const status: StatusReuniao = cfg.ativo && cfg.grupo_id ? "pendente" : "recebida";
  const [nova] = await db()<{ id: number; status: StatusReuniao }[]>`
    INSERT INTO reunioes (doc_id, titulo, link, texto, status) VALUES (${docId}, ${titulo}, ${link}, ${texto}, ${status})
    ON CONFLICT (doc_id) DO NOTHING RETURNING id, status`;
  if (nova) return { id: nova.id, nova: true, status: nova.status };
  const [ja] = await db()<{ id: number; status: StatusReuniao }[]>`SELECT id, status FROM reunioes WHERE doc_id = ${docId}`;
  return { id: ja.id, nova: false, status: ja.status };
}

// ---------- resumo pela IA ----------

export type Resumidor = (titulo: string, texto: string) => Promise<string>;

export function promptResumo(titulo: string, texto: string) {
  return [
    "Você recebe as anotações automáticas do Google Gemini de uma reunião dos sócios do ady (app de marketing para pequenos negócios).",
    "Escreva um resumo para o grupo de WhatsApp dos sócios, em português do Brasil.",
    "Formato do WhatsApp: negrito com um asterisco de cada lado (*assim*), itens de lista começando com •. Não use #, tabelas nem links.",
    "Seções nesta ordem, pulando as que ficarem vazias: *Principais pontos* (até 5 itens), *Decisões*, *Próximos passos* (cada item com o responsável na frente, ex.: • Jean: mandar a tabela de preços até segunda) e *Em aberto*.",
    "Frases curtas e diretas. Não invente nada que não esteja nas anotações. No máximo 1.500 caracteres.",
    "Responda só com o texto do resumo, sem título nem introdução.",
    `Reunião: ${titulo}`,
    `Anotações:\n${texto.slice(0, MAX_TEXTO_IA)}`,
  ].join("\n\n");
}

export const resumirOpenRouter: Resumidor = async (titulo, texto) => {
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.OPENROUTER_API_KEY ?? ""}`,
      "x-title": "ady roadmap",
    },
    body: JSON.stringify({
      model: process.env.OPENROUTER_MODEL || "anthropic/claude-haiku-4.5",
      max_tokens: 1500,
      messages: [{ role: "user", content: promptResumo(titulo, texto) }],
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error(`OpenRouter respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const corpo = (await r.json()) as { choices?: { message?: { content?: string } }[] };
  const saida = corpo.choices?.[0]?.message?.content?.trim();
  if (!saida) throw new Error("A IA não devolveu o resumo");
  return saida;
};

export const resumirClaude: Resumidor = async (titulo, texto) => {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
      max_tokens: 1500,
      messages: [{ role: "user", content: promptResumo(titulo, texto) }],
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error(`API da Anthropic respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const corpo = (await r.json()) as { content: { type: string; text?: string }[] };
  const saida = corpo.content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
  if (!saida) throw new Error("A IA não devolveu o resumo");
  return saida;
};

let resumidorDeTeste: Resumidor | null | undefined;
/** Só para testes: troca a IA por uma função conhecida (undefined volta ao normal; null = sem IA). */
export function usarResumidor(r: Resumidor | null | undefined) {
  resumidorDeTeste = r;
}
function resumidor(): Resumidor | null {
  if (resumidorDeTeste !== undefined) return resumidorDeTeste;
  if (process.env.OPENROUTER_API_KEY) return resumirOpenRouter;
  if (process.env.ANTHROPIC_API_KEY) return resumirClaude;
  return null;
}

// ---------- mensagem ----------

/** "Semanal - Marketing | Vendas | Produto - 2026/12/04 13:59 GMT-03:00 - Anotações do Gemini" → nome e data. */
export function partesDoTitulo(titulo: string): { nome: string; data: string | null } {
  const m = titulo.match(/^(.*?)\s*-\s*(\d{4})\/(\d{2})\/(\d{2})\b/);
  if (m) return { nome: m[1].trim() || titulo, data: `${m[2]}-${m[3]}-${m[4]}` };
  return { nome: titulo.replace(/\s*-\s*Anota[çc][õo]es do Gemini\s*$/i, "").trim() || titulo, data: null };
}

export function textoReuniao(r: { titulo: string; link: string; resumo: string | null }, hoje = hojeSP()) {
  const { nome, data } = partesDoTitulo(r.titulo);
  const partes = [`📝 *${nome}* · ${dataBR(data ?? hoje).slice(0, 5)}`];
  partes.push(r.resumo ? r.resumo.trim().slice(0, MAX_RESUMO) : "O resumo automático não ficou pronto desta vez; está tudo no documento abaixo.");
  partes.push(`📄 Anotações completas do Gemini:\n${r.link}`);
  return partes.join("\n\n");
}

// ---------- worker ----------

/** Tenta resumir uma reunião que ainda não tem resumo. Erro da IA conta como tentativa. */
async function resumirUma() {
  const sql = db();
  const [r] = await sql<{ id: number; titulo: string; texto: string }[]>`
    SELECT id, titulo, texto FROM reunioes
    WHERE resumo IS NULL AND tentativas_resumo < ${MAX_TENTATIVAS_RESUMO} AND status IN ('recebida', 'pendente')
    ORDER BY id LIMIT 1`;
  if (!r) return;
  const ia = resumidor();
  if (!ia) {
    await sql`UPDATE reunioes SET tentativas_resumo = ${MAX_TENTATIVAS_RESUMO}, erro = 'IA não configurada (OPENROUTER_API_KEY)' WHERE id = ${r.id}`;
    return;
  }
  try {
    const resumo = (await ia(r.titulo, r.texto)).trim().slice(0, MAX_RESUMO);
    await sql`UPDATE reunioes SET resumo = ${resumo}, tentativas_resumo = tentativas_resumo + 1, erro = NULL WHERE id = ${r.id}`;
  } catch (e) {
    await sql`UPDATE reunioes SET tentativas_resumo = tentativas_resumo + 1, erro = ${(e as Error).message.slice(0, 500)} WHERE id = ${r.id}`;
  }
}

export type EnvioReuniao = { id: number; grupoId: string; texto: string };

/**
 * Um passo do worker: faz o resumo que estiver faltando e devolve a próxima mensagem para mandar no grupo
 * (ou null). Só manda reunião liberada (pendente) cujo resumo ficou pronto ou desistiu depois das tentativas.
 */
export async function proximoPasso(): Promise<EnvioReuniao | null> {
  await resumirUma();
  const cfg = await configReunioes();
  if (!cfg.grupo_id) return null;
  const [r] = await db()<{ id: number; titulo: string; link: string; resumo: string | null }[]>`
    SELECT id, titulo, link, resumo FROM reunioes
    WHERE status = 'pendente' AND (resumo IS NOT NULL OR tentativas_resumo >= ${MAX_TENTATIVAS_RESUMO})
    ORDER BY id LIMIT 1`;
  if (!r) return null;
  return { id: r.id, grupoId: cfg.grupo_id, texto: textoReuniao(r) };
}

export async function registrarEnvioReuniao(id: number, ok: boolean, erro?: string | null) {
  if (ok) await db()`UPDATE reunioes SET status = 'enviada', enviada_em = now(), erro = NULL WHERE id = ${id}`;
  else await db()`UPDATE reunioes SET status = 'falhou', erro = ${(erro ?? "Falha no envio").slice(0, 500)} WHERE id = ${id}`;
}

/** Botão da tela: libera (de novo) para o grupo. Se o resumo tinha desistido, tenta a IA mais uma vez. */
export async function liberarReuniao(id: number) {
  const cfg = await configReunioes();
  if (!cfg.grupo_id) throw new ErroValidacao("Escolha o grupo dos sócios antes de enviar");
  const [r] = await db()<{ id: number }[]>`
    UPDATE reunioes SET status = 'pendente', erro = NULL,
      tentativas_resumo = CASE WHEN resumo IS NULL THEN ${MAX_TENTATIVAS_RESUMO - 1} ELSE tentativas_resumo END
    WHERE id = ${id} RETURNING id`;
  if (!r) throw new ErroValidacao("Reunião não encontrada");
}

export async function ultimasReunioes(n = 8) {
  return db()<Reuniao[]>`
    SELECT id, to_char(recebida_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS quando, titulo, link, resumo,
      tentativas_resumo, status, to_char(enviada_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS enviada_em, erro
    FROM reunioes ORDER BY id DESC LIMIT ${n}`;
}

// ---------- script do Google ----------

/** Google Apps Script que o Rafael cola em script.google.com (já vem com o endereço, o token e o filtro). */
export function scriptGoogle(urlPainel: string, filtro: string) {
  const f = filtro.replace(/['"\\]/g, "");
  return `// Manda as Anotações do Gemini da reunião "${f}" para o painel do roadmap,
// que faz o resumo e envia no grupo de WhatsApp dos sócios.
// Como instalar: cole tudo em script.google.com (Novo projeto), salve, escolha a função "instalar"
// lá em cima e clique em Executar. Autorize com a sua conta do Google. Pronto: roda sozinho a cada 15 minutos.

const PAINEL = "${urlPainel.replace(/\/$/, "")}/api/reunioes";
const TOKEN = "${tokenReunioes()}";
const FILTRO = "${f}";

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("verificar").timeBased().everyMinutes(15).create();
  verificar();
}

function verificar() {
  const props = PropertiesService.getScriptProperties();
  const enviados = JSON.parse(props.getProperty("enviados") || "[]");
  const desde = Utilities.formatDate(new Date(Date.now() - 3 * 24 * 3600 * 1000), "UTC", "yyyy-MM-dd'T'HH:mm:ss");
  const busca = DriveApp.searchFiles(
    "title contains 'Anotações do Gemini' and title contains '" + FILTRO + "' and modifiedDate > '" + desde + "'" +
    " and mimeType = 'application/vnd.google-apps.document' and trashed = false"
  );
  while (busca.hasNext()) {
    const arq = busca.next();
    const id = arq.getId();
    if (enviados.indexOf(id) >= 0) continue;
    // Espera 10 minutos depois de criado, para o Gemini terminar de escrever.
    if (Date.now() - arq.getDateCreated().getTime() < 10 * 60 * 1000) continue;
    const texto = DocumentApp.openById(id).getBody().getText();
    const r = UrlFetchApp.fetch(PAINEL, {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + TOKEN },
      payload: JSON.stringify({ docId: id, titulo: arq.getName(), link: arq.getUrl(), texto: texto }),
      muteHttpExceptions: true,
    });
    if (r.getResponseCode() === 200) {
      enviados.push(id);
      props.setProperty("enviados", JSON.stringify(enviados.slice(-50)));
    } else {
      console.log("Painel respondeu " + r.getResponseCode() + ": " + r.getContentText());
    }
  }
}
`;
}

// Demandas pelo WhatsApp: o Rafael escreve um pedido (função, bug ou ajuste) no grupo de demandas,
// o robô responde com a tarefa montada e só cria no quadro depois de um "ok".
// O worker (scripts/whatsapp.mjs) só repassa as mensagens do grupo; toda a conversa é decidida aqui.
// Áudio vira texto (transcrição) e imagem vai junto para a IA ler; a imagem é anexada à tarefa no "ok".
// O robô não responde a cada mensagem: guarda tudo e, 7 minutos depois da primeira, junta numa proposta só.
import { db } from "./db";
import { anexarNaTarefa, criarTarefa, enviarParaAgentes, ErroValidacao, registrarEvento, type ArquivoEnviado } from "./dados";
import { dataBR, diasUteisDepois, hojeSP } from "./rotulos";

export type TipoDemanda = "funcao" | "bug" | "ajuste";
export type Proposta = { titulo: string; tipo: TipoDemanda; objetivo_id: number; peso: number; descricao: string; prazo?: string | null };
export type Demanda = {
  id: number;
  criada_em: string;
  autor: string;
  pedido: string;
  proposta: Proposta;
  status: "pendente" | "criada" | "cancelada";
  tarefa_id: number | null;
  msg_id: string | null;
};

export type MensagemRecebida = {
  grupoId: string;
  texto: string;
  autor: string; // nome no WhatsApp (ou o número)
  numero: string; // só dígitos
  deMim: boolean; // mandada pelo próprio número conectado
  citadaId?: string | null; // id da mensagem respondida (citada), se houver
  mensagemId?: string | null; // id desta mensagem no WhatsApp (para a resposta citar)
  midia?: "audio" | "imagem" | "outra" | null; // mídia que veio sem o arquivo (não deu para baixar) ou que não é lida (vídeo, figurinha…)
  arquivo?: ArquivoMidia | null; // áudio ou imagem baixados pelo worker
};

/** Áudio ou imagem que chegou no grupo, em base64. */
export type ArquivoMidia = { tipo: "audio" | "imagem"; mime: string; base64: string };
export type Imagem = { mime: string; base64: string };

export type Resposta = {
  resposta: string | null;
  demandaId?: number;
  guardada?: boolean; // mensagem guardada para juntar com as próximas (sem resposta agora)
  reagir?: string; // emoji para reagir na mensagem (avisa que o robô viu, sem escrever no grupo)
  citar?: string | null; // id da mensagem do grupo a citar na resposta
};

type ObjetivoResumo = { id: number; nome: string; area_nome: string; tipo: string };

export const NOME_TIPO: Record<TipoDemanda, string> = { funcao: "Função nova", bug: "Bug", ajuste: "Ajuste" };
const NOME_PESO: Record<number, string> = { 1: "P (pequena)", 2: "M (média)", 3: "G (grande)" };
const PENDENTE_VALE_DIAS = 3;
/**
 * Prazo padrão em dias úteis por tamanho, quando ninguém falou de data (os agentes exigem prazo).
 * Na escala do time de agentes, não de um dev humano: o código sai em horas; o resto do prazo é a
 * aprovação da spec e o teste na homologação.
 */
const PRAZO_PADRAO: Record<number, number> = { 1: 1, 2: 2, 3: 3 };
const LIMITE_AUDIO_MB = 20;
const LIMITE_IMAGEM_MB = 5; // limite da IA para ler uma imagem
const TIPOS_IMAGEM = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
export const PREFIXO = "🤖";

/**
 * Espera antes de montar a proposta, em segundos: 7 minutos depois da primeira mensagem; se ainda estão chegando
 * mensagens, espera 1 minuto sem nada novo, até no máximo 12 minutos. Leitura da IA que falha é tentada de novo até 30 minutos.
 */
const ESPERA_PADRAO = { primeira: 7 * 60, silencio: 60, maximo: 12 * 60, desiste: 30 * 60 };
let espera = { ...ESPERA_PADRAO };
/** Para os testes: troca os tempos de espera (sem argumento, volta ao padrão). */
export function usarEspera(e?: Partial<typeof ESPERA_PADRAO>) {
  espera = { ...ESPERA_PADRAO, ...e };
}

// ---------- configuração ----------

export type ConfigDemandas = {
  grupo_id: string | null;
  grupo_nome: string | null;
  ativo: boolean;
  numeros: string[];
};

export async function configDemandas(): Promise<ConfigDemandas> {
  const [c] = await db()<{ g: string | null; n: string | null; a: boolean; nums: string }[]>`
    SELECT demandas_grupo_id AS g, demandas_grupo_nome AS n, demandas_ativo AS a, demandas_numeros AS nums
    FROM whatsapp WHERE id = 1`;
  return {
    grupo_id: c?.g ?? null,
    grupo_nome: c?.n ?? null,
    ativo: !!c?.a,
    numeros: (c?.nums ?? "").split("\n").filter(Boolean),
  };
}

/** Números em qualquer formato ("+55 (11) 99999-0000") viram só dígitos, um por linha. */
export function normalizarNumeros(texto: string) {
  return [
    ...new Set(
      texto
        .split(/[\n,;]+/)
        .map((s) => s.replace(/\D/g, ""))
        .filter((s) => s.length >= 10 && s.length <= 15),
    ),
  ];
}

export async function salvarConfigDemandas(d: { grupo_id: string; ativo: boolean; numeros: string }) {
  const sql = db();
  const [w] = await sql<{ grupos: { id: string; nome: string }[] }[]>`SELECT grupos FROM whatsapp WHERE id = 1`;
  const grupo = (w?.grupos ?? []).find((g) => g.id === d.grupo_id) ?? null;
  if (d.ativo && !grupo) throw new ErroValidacao("Escolha o grupo de demandas");
  await sql`UPDATE whatsapp SET demandas_grupo_id = ${grupo?.id ?? null}, demandas_grupo_nome = ${grupo?.nome ?? null},
    demandas_ativo = ${d.ativo}, demandas_numeros = ${normalizarNumeros(d.numeros).join("\n")}, atualizado_em = now()
    WHERE id = 1`;
}

export async function ultimasDemandas(n = 10) {
  return db()<(Demanda & { quando: string })[]>`
    SELECT id, to_char(criada_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS quando, autor, pedido, proposta,
      status, tarefa_id, msg_id
    FROM demandas ORDER BY id DESC LIMIT ${n}`;
}

// ---------- leitura do pedido (IA) ----------

export type EntradaIA = {
  texto: string;
  imagens?: Imagem[]; // print ou foto mandada junto (a IA olha a imagem)
  deAudio?: boolean; // o texto é a transcrição de um áudio
  objetivos: ObjetivoResumo[];
  aberta: { pedido: string; proposta: Proposta } | null; // pedido ainda sem ok, para saber se a mensagem é ajuste
};
export type SaidaIA = Partial<Proposta> & { acao?: "nova" | "ajuste" };
export type LeitorIA = (e: EntradaIA) => Promise<SaidaIA>;

/** Leitura por regras simples (título = começo do texto, objetivo em aberto). Usada nos testes. */
export const leitorSimples: LeitorIA = async ({ texto: bruto, aberta, imagens }) => {
  const texto = bruto || (imagens?.length ? "Ver imagem anexada" : "");
  if (aberta) {
    // Sem IA não dá para reescrever: o ajuste entra no fim da descrição.
    return { acao: "ajuste", ...aberta.proposta, descricao: `${aberta.proposta.descricao}\n\nAjuste: ${texto}` };
  }
  const primeira = texto.split("\n")[0].replace(/^(bug|erro|ajuste|fun[cç][aã]o|melhoria)\s*[:\-–]\s*/i, "").trim();
  const titulo = primeira.length > 120 ? `${primeira.slice(0, 117)}…` : primeira;
  return { acao: "nova", titulo, tipo: tipoPorPalavras(texto), peso: 2, descricao: texto };
};

export function tipoPorPalavras(texto: string): TipoDemanda {
  const t = semAcento(texto.toLowerCase());
  if (/\b(bug|erro|quebr|nao funciona|travou|trava|falha)/.test(t)) return "bug";
  if (/\b(ajust|mud|troc|melhor|corrig)/.test(t)) return "ajuste";
  return "funcao";
}

const SCHEMA_PROPOSTA = {
  type: "object",
  properties: {
    acao: {
      type: "string",
      enum: ["nova", "ajuste"],
      description: "ajuste = a mensagem corrige o pedido em aberto; nova = é outro pedido. Sem pedido em aberto, sempre nova.",
    },
    titulo: { type: "string", description: "Título curto da tarefa (até 80 caracteres), começando com verbo" },
    tipo: { type: "string", enum: ["funcao", "bug", "ajuste"], description: "funcao = algo novo; bug = algo quebrado; ajuste = mudar algo que já existe" },
    objetivo_id: {
      type: "integer",
      description: "id do objetivo da lista que mais combina com o pedido. Use 0 só se nenhum tiver relação; aí o robô pergunta ao Rafael.",
    },
    peso: { type: "integer", enum: [1, 2, 3], description: "Tamanho: 1 pequeno (horas), 2 médio (1 a 3 dias), 3 grande (mais que isso)" },
    prazo: {
      type: "string",
      description: "Data de entrega AAAA-MM-DD, só se a pessoa falou de prazo (\"até sexta\", \"dia 10\"). Senão, string vazia.",
    },
    descricao: {
      type: "string",
      description:
        "Em português simples, sem jargão técnico: o que o usuário vê hoje, o que deve mudar e uma linha 'Pronto quando: ...' com o critério de aceite. Use só o que foi dito; não invente detalhes.",
    },
  },
  required: ["acao", "titulo", "tipo", "objetivo_id", "peso", "descricao"],
};

/** Texto enviado à IA: lista de objetivos, pedido em aberto (se houver) e a mensagem nova. */
function promptIA(e: EntradaIA) {
  const { texto, objetivos, aberta } = e;
  const lista = objetivos.map((o) => `${o.id} | ${o.area_nome} | ${o.nome}`).join("\n");
  const partes = [
    "Você recebe pedidos de trabalho para o time que desenvolve o ady (app de marketing para pequenos negócios) e monta a tarefa para o painel.",
    `Hoje é ${hojeSP()} (${new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "America/Sao_Paulo" }).format(new Date())}).`,
    `Objetivos do roadmap (id | área | nome):\n${lista}`,
  ];
  if (aberta) {
    partes.push(
      `Pedido em aberto, ainda não confirmado:\n${aberta.pedido}\n\nProposta atual (JSON):\n${JSON.stringify(aberta.proposta)}`,
      "Se a nova mensagem corrige ou complementa esse pedido, devolva acao=ajuste com a proposta inteira já corrigida. Se for outro pedido, acao=nova.",
    );
  }
  partes.push(
    "A nova mensagem junta tudo o que a pessoa mandou em sequência (texto, áudios e prints, na ordem). Trate como um pedido só e escreva a tarefa completa, juntando os detalhes de todas as partes.",
  );
  if (e.deAudio) {
    partes.push("A nova mensagem tem transcrição automática de um áudio: pode ter fala solta e palavras trocadas. Entenda a intenção e escreva a tarefa limpa.");
  }
  if (e.imagens?.length) {
    partes.push(
      `A nova mensagem veio com imagem${e.imagens.length > 1 ? ` (${e.imagens.length} imagens)` : ""} (normalmente um print da tela do ady ou uma foto do problema). Olhe a imagem para entender o pedido e diga na descrição o que ela mostra de importante (qual tela, mensagem de erro, o que está errado). A imagem será anexada à tarefa.`,
    );
  }
  partes.push(`Nova mensagem:\n${texto || "(sem texto, só a imagem)"}`);
  return partes.join("\n\n");
}

/** Lê o pedido pelo OpenRouter (API no formato da OpenAI). Precisa de OPENROUTER_API_KEY. */
export const leitorOpenRouter: LeitorIA = async (e) => {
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
      tools: [{ type: "function", function: { name: "proposta", description: "Tarefa montada a partir do pedido", parameters: SCHEMA_PROPOSTA } }],
      tool_choice: { type: "function", function: { name: "proposta" } },
      messages: [
        {
          role: "user",
          content: e.imagens?.length
            ? [
                ...e.imagens.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.base64}` } })),
                { type: "text", text: promptIA(e) },
              ]
            : promptIA(e),
        },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`OpenRouter respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const corpo = (await r.json()) as { choices?: { message?: { tool_calls?: { function?: { arguments?: string } }[]; content?: string } }[] };
  const args = corpo.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!args) throw new Error("A IA não devolveu a tarefa");
  return JSON.parse(args) as SaidaIA;
};

/** Lê o pedido direto na API da Anthropic. Precisa de ANTHROPIC_API_KEY. */
export const leitorClaude: LeitorIA = async (e) => {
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
      tools: [{ name: "proposta", description: "Tarefa montada a partir do pedido", input_schema: SCHEMA_PROPOSTA }],
      tool_choice: { type: "tool", name: "proposta" },
      messages: [
        {
          role: "user",
          content: [
            ...(e.imagens ?? []).map((i) => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.base64 } })),
            { type: "text", text: promptIA(e) },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`API da Anthropic respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const corpo = (await r.json()) as { content: { type: string; input?: SaidaIA }[] };
  const uso = corpo.content.find((c) => c.type === "tool_use");
  if (!uso?.input) throw new Error("A IA não devolveu a tarefa");
  return uso.input;
};

/** Qual IA está configurada (OpenRouter tem preferência). */
export function iaConfigurada(): "openrouter" | "anthropic" | null {
  if (process.env.OPENROUTER_API_KEY) return "openrouter";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

let leitorDeTeste: LeitorIA | null = null;
/** Só para testes: troca a IA por uma função conhecida (null volta ao normal). */
export function usarLeitor(l: LeitorIA | null) {
  leitorDeTeste = l;
}
function leitor(): LeitorIA | null {
  if (leitorDeTeste) return leitorDeTeste;
  const ia = iaConfigurada();
  return ia === "openrouter" ? leitorOpenRouter : ia === "anthropic" ? leitorClaude : null;
}

// ---------- transcrição de áudio ----------

export type Transcritor = (audio: Buffer, mime: string) => Promise<string>;

/** Formato do áudio pelo tipo (o WhatsApp manda "audio/ogg; codecs=opus"). */
export function formatoAudio(mime: string) {
  const m = mime.toLowerCase();
  if (m.includes("ogg") || m.includes("opus")) return "ogg";
  if (m.includes("mp4") || m.includes("m4a")) return "m4a";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("wav")) return "wav";
  if (m.includes("webm")) return "webm";
  if (m.includes("aac")) return "aac";
  return "ogg";
}

/** Transcreve pelo OpenRouter, com a mesma OPENROUTER_API_KEY da leitura dos pedidos. */
export const transcreverOpenRouter: Transcritor = async (audio, mime) => {
  const r = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.OPENROUTER_API_KEY ?? ""}`,
      "x-title": "ady roadmap",
    },
    body: JSON.stringify({
      model: process.env.OPENROUTER_TRANSCRICAO_MODEL || "openai/whisper-1",
      input_audio: { data: audio.toString("base64"), format: formatoAudio(mime) },
      language: "pt",
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error(`OpenRouter (transcrição) respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const corpo = (await r.json()) as { text?: string };
  return String(corpo.text ?? "").trim();
};

/** Transcreve direto na OpenAI. Precisa de OPENAI_API_KEY (alternativa a quem só tem a chave da Anthropic). */
export const transcreverOpenAI: Transcritor = async (audio, mime) => {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: mime.split(";")[0] }), `audio.${formatoAudio(mime)}`);
  form.append("model", process.env.OPENAI_TRANSCRICAO_MODEL || "gpt-4o-mini-transcribe");
  form.append("language", "pt");
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ""}` },
    body: form,
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error(`OpenAI (transcrição) respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const corpo = (await r.json()) as { text?: string };
  return String(corpo.text ?? "").trim();
};

/** Quem transcreve: OpenRouter (mesma chave dos pedidos) ou OpenAI. A API da Anthropic não transcreve áudio. */
export function transcricaoConfigurada(): "openrouter" | "openai" | null {
  if (process.env.OPENROUTER_API_KEY) return "openrouter";
  if (process.env.OPENAI_API_KEY) return "openai";
  return null;
}

let transcritorDeTeste: Transcritor | null = null;
/** Só para testes: troca a transcrição por uma função conhecida (null volta ao normal). */
export function usarTranscritor(t: Transcritor | null) {
  transcritorDeTeste = t;
}
function transcritor(): Transcritor | null {
  if (transcritorDeTeste) return transcritorDeTeste;
  const t = transcricaoConfigurada();
  return t === "openrouter" ? transcreverOpenRouter : t === "openai" ? transcreverOpenAI : null;
}

/** Corrige o que veio da IA: campos faltando, objetivo inexistente (vira 0 = a definir), tamanho fora de 1 a 3. */
function arrumar(s: SaidaIA, base: Proposta | null, texto: string, objetivos: ObjetivoResumo[]): Proposta {
  const ids = new Set(objetivos.map((o) => o.id));
  const titulo = String(s.titulo ?? base?.titulo ?? "").trim().slice(0, 300) || texto.slice(0, 120);
  const tipo: TipoDemanda = (["funcao", "bug", "ajuste"] as const).includes(s.tipo as TipoDemanda)
    ? (s.tipo as TipoDemanda)
    : (base?.tipo ?? tipoPorPalavras(texto));
  const objetivo = Number(s.objetivo_id);
  const peso = Number(s.peso);
  const prazoIA = /^\d{4}-\d{2}-\d{2}$/.test(String(s.prazo ?? "")) && String(s.prazo) >= hojeSP() ? String(s.prazo) : null;
  return {
    titulo,
    tipo,
    objetivo_id: ids.has(objetivo) ? objetivo : base && ids.has(base.objetivo_id) ? base.objetivo_id : 0,
    peso: [1, 2, 3].includes(peso) ? peso : (base?.peso ?? 2),
    descricao: String(s.descricao ?? base?.descricao ?? texto).trim().slice(0, 10000) || texto,
    prazo: prazoIA ?? base?.prazo ?? null,
  };
}

// ---------- conversa ----------

export function semAcento(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}
function comando(texto: string) {
  return semAcento(texto.toLowerCase())
    .replace(/[^\p{L}\p{N}\s👍]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}
const CONFIRMA = new Set(["ok", "okay", "sim", "pode", "pode criar", "cria", "criar", "confirmo", "confirma", "manda", "beleza", "blz", "isso", "👍", "ok pode criar"]);
const CANCELA = new Set(["cancelar", "cancela", "cancelado", "nao", "esquece", "descarta", "descartar", "apaga"]);
const AJUDA = new Set(["ajuda", "help", "como funciona", "menu", "pendentes"]);
const PRONTO = new Set(["pronto", "pode montar", "monta", "monte", "so isso", "e isso", "terminei", "fim"]);

function linkTarefa(id: number) {
  const base = (process.env.APP_URL || "https://roadmap.useady.com.br").replace(/\/$/, "");
  return `${base}/app/tarefas/${id}`;
}

/** Prazo que vai para a tarefa: o que a pessoa disse ou o padrão pelo tamanho. */
export function prazoDa(p: Proposta) {
  return p.prazo || diasUteisDepois(hojeSP(), PRAZO_PADRAO[p.peso] ?? 2);
}

export function textoProposta(p: Proposta, objetivo: ObjetivoResumo | undefined, ajuste: boolean, ouvido?: string, mensagens = 1) {
  return [
    `${PREFIXO} *${ajuste ? "Tarefa ajustada" : "Nova tarefa"}*${mensagens > 1 ? ` (juntei ${mensagens} mensagens)` : ""}`,
    ...(ouvido ? [`🎤 _Ouvi:_ "${ouvido.length > 400 ? `${ouvido.slice(0, 397)}…` : ouvido}"`] : []),
    "",
    `*${p.titulo}*`,
    `${NOME_TIPO[p.tipo]} · tamanho ${NOME_PESO[p.peso]}`,
    objetivo ? `Objetivo: ${objetivo.nome} (${objetivo.area_nome})` : "Objetivo: *ainda não sei*. Diga em qual área ou objetivo isso entra.",
    `Prazo: ${dataBR(prazoDa(p))}${p.prazo ? "" : " (pelo tamanho)"}`,
    "",
    p.descricao,
    "",
    "Responda *ok* para criar e mandar para o time de agentes, *cancelar* para descartar, ou escreva o que mudar.",
  ].join("\n");
}

const TEXTO_AJUDA = [
  `${PREFIXO} *Como mandar uma demanda*`,
  "",
  "1. Mande o pedido do seu jeito: texto, áudio ou print (função nova, bug ou ajuste), em quantas mensagens precisar.",
  "2. Eu marco 👀 na primeira, espero 7 minutos para juntar tudo e respondo com a tarefa montada. Com pressa, mande *pronto*.",
  "3. Responda *ok* para criar e mandar para o time de agentes, *cancelar* para descartar, ou escreva o que mudar (ex.: \"é na área de Agenda\", \"é grande\", \"prazo sexta\").",
  "",
  "Com mais de um pedido esperando, responda citando a minha mensagem do pedido certo.",
].join("\n");

async function objetivosAtivos() {
  return db()<ObjetivoResumo[]>`
    SELECT id, nome, area_nome, tipo FROM v_objetivos
    WHERE status NOT IN ('entregue', 'cancelado') ORDER BY area_ordem, nome`;
}

async function demandaAlvo(citadaId: string | null | undefined) {
  if (citadaId) {
    const [d] = await db()<Demanda[]>`SELECT * FROM demandas WHERE msg_id = ${citadaId} ORDER BY id DESC LIMIT 1`;
    if (d) return { demanda: d, citada: true };
  }
  const [d] = await db()<Demanda[]>`
    SELECT * FROM demandas WHERE status = 'pendente' AND atualizada_em > now() - make_interval(days => ${PENDENTE_VALE_DIAS})
    ORDER BY atualizada_em DESC, id DESC LIMIT 1`;
  return { demanda: d ?? null, citada: false };
}

async function pendentesAlem(id: number) {
  const [r] = await db()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM demandas WHERE status = 'pendente' AND id <> ${id}
      AND atualizada_em > now() - make_interval(days => ${PENDENTE_VALE_DIAS})`;
  return r.n;
}

/**
 * Chave para comparar números do Brasil: sem o 55 e sem o 9 da frente do celular.
 * O WhatsApp de muitos celulares antigos é registrado sem o 9 (55 11 8888-7777), e na tela a pessoa
 * digita com o 9 e às vezes sem o 55; os três jeitos precisam bater.
 */
export function chaveNumero(numero: string) {
  let d = numero.replace(/\D/g, "");
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length === 11 && d[2] === "9") d = d.slice(0, 2) + d.slice(3);
  return d;
}

/** Quem pode mandar demandas: o próprio número conectado e os números liberados na tela. */
function autorizado(cfg: ConfigDemandas, m: MensagemRecebida) {
  if (m.deMim) return true;
  const chave = m.numero ? chaveNumero(m.numero) : "";
  return !!chave && cfg.numeros.some((n) => chaveNumero(n) === chave);
}

/** Áudio vira texto; imagem segue para a IA. Devolve uma resposta pronta quando não dá para seguir. */
async function lerMidia(m: MensagemRecebida): Promise<{ texto: string; imagem: Imagem | null; ouvido?: string } | { resposta: string }> {
  const legenda = (m.texto ?? "").trim();
  const a = m.arquivo;
  if (a?.tipo === "audio") {
    const t = transcritor();
    if (!t) return { resposta: `${PREFIXO} A transcrição de áudio não está configurada no painel. Pode escrever o pedido?` };
    const bytes = Buffer.from(a.base64, "base64");
    if (!bytes.length) return { resposta: `${PREFIXO} Não consegui baixar o áudio. Mande de novo?` };
    if (bytes.length > LIMITE_AUDIO_MB * 1024 * 1024) return { resposta: `${PREFIXO} Esse áudio é longo demais para mim. Mande um mais curto ou escreva.` };
    let ouvido: string;
    try {
      ouvido = await t(bytes, a.mime);
    } catch (e) {
      console.error("[demandas] falha ao transcrever o áudio:", (e as Error).message);
      return { resposta: `${PREFIXO} Não consegui ouvir o áudio agora (a transcrição não respondeu). Mande de novo em alguns minutos ou escreva.` };
    }
    if (!ouvido) return { resposta: `${PREFIXO} Não entendi nada nesse áudio. Pode gravar de novo ou escrever?` };
    return { texto: legenda ? `${legenda}\n${ouvido}` : ouvido, imagem: null, ouvido };
  }
  if (a?.tipo === "imagem") {
    const mime = a.mime.split(";")[0].trim().toLowerCase();
    const tamanho = Math.floor((a.base64.length * 3) / 4);
    if (!TIPOS_IMAGEM.has(mime) || !tamanho) return { resposta: `${PREFIXO} Não consegui abrir essa imagem. Mande como foto (não como arquivo) ou descreva em texto.` };
    if (tamanho > LIMITE_IMAGEM_MB * 1024 * 1024) return { resposta: `${PREFIXO} Essa imagem é grande demais para eu ler. Mande um print menor.` };
    return { texto: legenda, imagem: { mime, base64: a.base64 } };
  }
  if (!legenda) {
    if (m.midia === "audio") return { resposta: `${PREFIXO} Não consegui baixar o áudio. Mande de novo?` };
    if (m.midia === "imagem") return { resposta: `${PREFIXO} Não consegui baixar a imagem. Mande de novo?` };
    if (m.midia) return { resposta: `${PREFIXO} Ainda não entendo vídeo, figurinha nem arquivo. Mande o pedido em texto, áudio ou print.` };
  }
  return { texto: legenda, imagem: null };
}

export async function receberMensagem(m: MensagemRecebida): Promise<Resposta> {
  const cfg = await configDemandas();
  if (!cfg.ativo || !cfg.grupo_id || m.grupoId !== cfg.grupo_id) return { resposta: null };
  if (!autorizado(cfg, m)) {
    // Aparece nos logs do roadmap-web: ajuda a descobrir o número certo para liberar na tela.
    console.warn(`[demandas] mensagem de número não liberado: ${m.numero || "(o WhatsApp não informou o número)"} (${m.autor})`);
    return { resposta: null };
  }
  if ((m.texto ?? "").trim().startsWith(PREFIXO)) return { resposta: null }; // mensagem do próprio robô
  const lido = await lerMidia(m);
  if ("resposta" in lido) return { resposta: lido.resposta };
  const { texto, imagem, ouvido } = lido;
  if (!texto && !imagem) return { resposta: null };

  // Comandos (ok, cancelar, ajuda) valem por texto ou falados no áudio; imagem é sempre conteúdo do pedido.
  const cmd = imagem ? "" : comando(texto);
  if (AJUDA.has(cmd)) return { resposta: TEXTO_AJUDA };
  const guardadas = await mensagensGuardadas(m.grupoId);

  if (PRONTO.has(cmd)) {
    if (!guardadas.length) return { resposta: `${PREFIXO} Não tem mensagem esperando para eu juntar. Mande o pedido que eu monto a tarefa.` };
    const r = await montar(guardadas, m.citadaId);
    return "falha" in r ? { resposta: r.falha } : r;
  }

  if (CONFIRMA.has(cmd) || CANCELA.has(cmd)) {
    if (guardadas.length) {
      if (CANCELA.has(cmd)) {
        await apagarGuardadas(guardadas);
        const n = guardadas.length;
        return { resposta: `${PREFIXO} Descartei ${n === 1 ? "a mensagem que eu ia juntar" : `as ${n} mensagens que eu ia juntar`}. Nenhuma tarefa foi mexida.` };
      }
      // "ok" com mensagens ainda guardadas: junta agora. Se elas só ajustam o pedido em aberto, já cria com o ajuste.
      const r = await montar(guardadas, m.citadaId);
      if ("falha" in r) return { resposta: r.falha };
      if (!r.ajuste || !r.temObjetivo) return r;
      const [d] = await db()<Demanda[]>`SELECT * FROM demandas WHERE id = ${r.demandaId}`;
      return criar(d, m.autor);
    }
    const { demanda } = await demandaAlvo(m.citadaId);
    if (!demanda) return { resposta: `${PREFIXO} Não tem pedido esperando confirmação. Mande o pedido que eu monto a tarefa.` };
    if (demanda.status === "criada") return { resposta: `${PREFIXO} Essa já virou tarefa: ${linkTarefa(demanda.tarefa_id ?? 0)}` };
    if (demanda.status === "cancelada") return { resposta: `${PREFIXO} Esse pedido já tinha sido descartado.` };
    if (CANCELA.has(cmd)) {
      await db()`UPDATE demandas SET status = 'cancelada', atualizada_em = now() WHERE id = ${demanda.id}`;
      await db()`DELETE FROM demanda_arquivos WHERE demanda_id = ${demanda.id}`;
      return { resposta: `${PREFIXO} Descartado: _${demanda.proposta.titulo}_.` };
    }
    return criar(demanda, m.autor);
  }

  // Texto livre (ou áudio, ou imagem): guarda e responde depois, juntando com o que mais chegar.
  if (!leitor()) return { resposta: `${PREFIXO} A IA não está configurada no painel, então ainda não consigo ler pedidos.` };
  const sql = db();
  await sql`INSERT INTO demanda_mensagens (grupo_id, autor, texto, ouvido, imagem_tipo, imagem, citada_id, msg_id)
    VALUES (${m.grupoId}, ${m.autor}, ${texto}, ${ouvido ?? null}, ${imagem?.mime ?? null},
      ${imagem ? Buffer.from(imagem.base64, "base64") : null}, ${m.citadaId ?? null}, ${m.mensagemId ?? null})`;
  return { resposta: null, guardada: true, ...(guardadas.length ? {} : { reagir: "👀" }) };
}

type Guardada = {
  id: number;
  autor: string;
  texto: string;
  ouvido: string | null;
  imagem_tipo: string | null;
  imagem: Buffer | null;
  citada_id: string | null;
  msg_id: string | null;
};

async function mensagensGuardadas(grupoId: string) {
  return db()<Guardada[]>`SELECT id, autor, texto, ouvido, imagem_tipo, imagem, citada_id, msg_id
    FROM demanda_mensagens WHERE grupo_id = ${grupoId} ORDER BY id`;
}

async function apagarGuardadas(lote: Guardada[]) {
  await db()`DELETE FROM demanda_mensagens WHERE id IN ${db()(lote.map((g) => g.id))}`;
}

type Montada = { resposta: string; demandaId: number; ajuste: boolean; temObjetivo: boolean; citar: string | null };

/** Junta as mensagens guardadas numa leitura só da IA: vira pedido novo ou ajuste do pedido em aberto. */
async function montar(lote: Guardada[], citadaDoComando?: string | null): Promise<Montada | { falha: string }> {
  const l = leitor();
  if (!l) return { falha: `${PREFIXO} A IA não está configurada no painel, então ainda não consigo ler pedidos.` };
  const citadaId = [...lote].reverse().find((g) => g.citada_id)?.citada_id ?? citadaDoComando ?? null;
  const { demanda, citada } = await demandaAlvo(citadaId);
  const objetivos = await objetivosAtivos();
  const aberta = demanda && demanda.status === "pendente" ? demanda : null;
  const emAberto = aberta ? { pedido: aberta.pedido, proposta: aberta.proposta } : null;
  const umAutor = new Set(lote.map((g) => g.autor)).size === 1;
  const texto = lote
    .filter((g) => g.texto)
    .map((g) => (umAutor ? g.texto : `${g.autor}: ${g.texto}`))
    .join("\n");
  // A IA lê no máximo 5 imagens por vez (as últimas); todas são anexadas à tarefa.
  const comImagem = lote.filter((g) => g.imagem && g.imagem_tipo);
  const imagens = comImagem.slice(-5).map((g) => ({ mime: g.imagem_tipo!, base64: g.imagem!.toString("base64") }));
  const ouvidos = lote.map((g) => g.ouvido).filter((o): o is string => !!o);
  // Na leitura por regras não dá para saber se texto solto é ajuste: só vale como ajuste quando cita o pedido.
  let saida: SaidaIA;
  try {
    saida = await l({
      texto,
      objetivos,
      aberta: l === leitorSimples && !citada ? null : emAberto,
      ...(imagens.length ? { imagens } : {}),
      ...(ouvidos.length ? { deAudio: true } : {}),
    });
  } catch (e) {
    console.error("[demandas] falha ao ler o pedido com a IA:", (e as Error).message);
    return { falha: `${PREFIXO} Não consegui ler o pedido agora (a IA não respondeu). Mande de novo em alguns minutos.` };
  }
  // Mensagem citando o pedido é sempre ajuste dele.
  const ajuste = !!aberta && (citada || saida.acao === "ajuste");
  const proposta = arrumar(saida, ajuste ? aberta!.proposta : null, texto || "Ver imagem anexada", objetivos);
  const objetivo = objetivos.find((o) => o.id === proposta.objetivo_id);
  const linhas = lote
    .map((g) => `${g.autor}${g.ouvido ? " (áudio)" : g.imagem ? " (imagem)" : ""}: ${g.texto || "[imagem sem texto]"}`)
    .join("\n");
  const sql = db();
  let id: number;
  if (ajuste) {
    id = aberta!.id;
    await sql`UPDATE demandas SET proposta = ${sql.json(proposta)}, pedido = ${`${aberta!.pedido}\n\n${linhas}`},
      atualizada_em = now(), msg_id = NULL WHERE id = ${id}`;
  } else {
    [{ id }] = await sql<{ id: number }[]>`
      INSERT INTO demandas (autor, pedido, proposta) VALUES (${lote[0].autor}, ${linhas}, ${sql.json(proposta)})
      RETURNING id`;
  }
  if (comImagem.length) {
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM demanda_arquivos WHERE demanda_id = ${id}`;
    let i = n;
    for (const g of comImagem) {
      const ext = g.imagem_tipo!.split("/")[1].replace("jpeg", "jpg");
      await sql`INSERT INTO demanda_arquivos (demanda_id, nome, tipo, dados)
        VALUES (${id}, ${`whatsapp-${id}-${++i}.${ext}`}, ${g.imagem_tipo}, ${g.imagem})`;
    }
  }
  await apagarGuardadas(lote);
  const ouvido = ouvidos.join(" … ");
  return {
    resposta: textoProposta(proposta, objetivo, ajuste, ouvido || undefined, lote.length),
    demandaId: id,
    ajuste,
    temObjetivo: !!objetivo,
    citar: [...lote].reverse().find((g) => g.msg_id)?.msg_id ?? null,
  };
}

/**
 * Chamado pelo worker a cada 30 segundos: quando as mensagens guardadas já esperaram o bastante,
 * junta tudo e devolve uma resposta só para o grupo.
 */
export async function processarGuardadas(): Promise<Resposta> {
  const cfg = await configDemandas();
  const sql = db();
  if (!cfg.ativo || !cfg.grupo_id) {
    await sql`DELETE FROM demanda_mensagens`;
    return { resposta: null };
  }
  await sql`DELETE FROM demanda_mensagens WHERE grupo_id <> ${cfg.grupo_id}`;
  const [t] = await sql<{ pronto: boolean | null; desiste: boolean | null }[]>`
    SELECT (min(recebida_em) <= now() - make_interval(secs => ${espera.primeira})
             AND max(recebida_em) <= now() - make_interval(secs => ${espera.silencio}))
           OR min(recebida_em) <= now() - make_interval(secs => ${espera.maximo}) AS pronto,
           min(recebida_em) <= now() - make_interval(secs => ${espera.desiste}) AS desiste
    FROM demanda_mensagens WHERE grupo_id = ${cfg.grupo_id}`;
  if (!t?.pronto) return { resposta: null };
  const lote = await mensagensGuardadas(cfg.grupo_id);
  if (!lote.length) return { resposta: null };
  const r = await montar(lote);
  if (!("falha" in r)) return { resposta: r.resposta, demandaId: r.demandaId, citar: r.citar };
  // IA fora do ar: tenta de novo na próxima rodada; depois de muito tempo, avisa uma vez e descarta.
  if (!t.desiste) return { resposta: null };
  await apagarGuardadas(lote);
  return { resposta: r.falha, citar: lote.at(-1)?.msg_id ?? null };
}

/** Imagens guardadas do pedido, no formato que o histórico da tarefa aceita como anexo. */
async function arquivosDaDemanda(id: number): Promise<ArquivoEnviado[]> {
  const linhas = await db()<{ nome: string; dados: Buffer }[]>`SELECT nome, dados FROM demanda_arquivos WHERE demanda_id = ${id} ORDER BY id`;
  return linhas.slice(-10).map((a) => ({
    name: a.nome,
    size: a.dados.length,
    arrayBuffer: async () => a.dados.buffer.slice(a.dados.byteOffset, a.dados.byteOffset + a.dados.length) as ArrayBuffer,
  }));
}

/** No "ok": cria a tarefa (com prazo), anexa as imagens, guarda o pedido no histórico e manda para o time de agentes. */
async function criar(d: Demanda, autor: string): Promise<Resposta> {
  const p = d.proposta;
  if (!p.objetivo_id) {
    return { resposta: `${PREFIXO} Antes de criar, me diga em qual área ou objetivo essa tarefa entra.` };
  }
  const descricao = `${p.descricao}\n\n**Tipo:** ${NOME_TIPO[p.tipo] ?? p.tipo}`;
  const quem = autor || "WhatsApp";
  let tarefaId: number;
  try {
    tarefaId = await criarTarefa({ objetivo_id: p.objetivo_id, titulo: p.titulo, peso: p.peso, descricao, prazo: prazoDa(p) });
  } catch (e) {
    if (e instanceof ErroValidacao) return { resposta: `${PREFIXO} Não consegui criar: ${e.message}.` };
    throw e;
  }
  await db()`UPDATE demandas SET status = 'criada', tarefa_id = ${tarefaId}, atualizada_em = now() WHERE id = ${d.id}`;
  const pedido = `Pedido recebido pelo WhatsApp:\n\n${d.pedido}`;
  // As imagens vão para o bloco Anexos da tarefa (no topo, à vista); o pedido fica no histórico.
  const imagens = await arquivosDaDemanda(d.id);
  let aviso = "";
  if (imagens.length) {
    try {
      await anexarNaTarefa(tarefaId, quem, imagens);
    } catch (e) {
      if (!(e instanceof ErroValidacao)) throw e;
      aviso = `\n\n(As imagens não puderam ser anexadas: ${e.message}.)`; // não segura a tarefa
    }
  }
  await registrarEvento(tarefaId, quem, "registro", `${pedido}${aviso}`);
  await db()`DELETE FROM demanda_arquivos WHERE demanda_id = ${d.id}`;

  // Toda demanda do grupo vai direto para o time de agentes.
  let agentes = "Mandei para o time de agentes. A spec chega no painel para você aprovar.";
  try {
    await enviarParaAgentes(tarefaId, quem, "Enviada para os agentes automaticamente (pedido do grupo de demandas do WhatsApp)");
  } catch (e) {
    if (!(e instanceof ErroValidacao)) throw e;
    agentes = `⚠️ Não consegui mandar para os agentes: ${e.message}. Mande pelo painel.`;
  }
  const [o] = await db()<{ nome: string }[]>`SELECT nome FROM objetivos WHERE id = ${p.objetivo_id}`;
  const outras = await pendentesAlem(d.id);
  return {
    resposta: [
      `${PREFIXO} ✅ Criada no quadro: *${p.titulo}*`,
      `Objetivo: ${o?.nome ?? "?"} · prazo ${dataBR(prazoDa(p))}`,
      ...(imagens.length ? [`${imagens.length === 1 ? "1 imagem anexada" : `${imagens.length} imagens anexadas`} à tarefa.`] : []),
      agentes,
      linkTarefa(tarefaId),
      ...(outras ? ["", `Ainda ${outras === 1 ? "tem 1 pedido esperando" : `tem ${outras} pedidos esperando`} confirmação.`] : []),
    ].join("\n"),
  };
}

/** O worker avisa qual mensagem do WhatsApp levou a proposta, para o "ok" citando funcionar. */
export async function marcarMensagemDaDemanda(id: number, msgId: string) {
  await db()`UPDATE demandas SET msg_id = ${msgId} WHERE id = ${id}`;
}

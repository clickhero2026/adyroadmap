// Demandas pelo WhatsApp: o Rafael escreve um pedido (função, bug ou ajuste) no grupo de demandas,
// o robô responde com a tarefa montada e só cria no quadro depois de um "ok".
// O worker (scripts/whatsapp.mjs) só repassa as mensagens do grupo; toda a conversa é decidida aqui.
import { db } from "./db";
import { criarTarefa, ErroValidacao, registrarEvento } from "./dados";

export type TipoDemanda = "funcao" | "bug" | "ajuste";
export type Proposta = { titulo: string; tipo: TipoDemanda; objetivo_id: number; peso: number; descricao: string };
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
  midia?: "audio" | "outra" | null; // mídia sem texto
};

export type Resposta = { resposta: string | null; demandaId?: number };

type ObjetivoResumo = { id: number; nome: string; area_nome: string; tipo: string };

export const NOME_TIPO: Record<TipoDemanda, string> = { funcao: "Função nova", bug: "Bug", ajuste: "Ajuste" };
const NOME_PESO: Record<number, string> = { 1: "P (pequena)", 2: "M (média)", 3: "G (grande)" };
const PENDENTE_VALE_DIAS = 3;
export const PREFIXO = "🤖";

// ---------- configuração ----------

export type ConfigDemandas = {
  grupo_id: string | null;
  grupo_nome: string | null;
  ativo: boolean;
  numeros: string[];
  objetivo_id: number | null;
};

export async function configDemandas(): Promise<ConfigDemandas> {
  const [c] = await db()<{ g: string | null; n: string | null; a: boolean; nums: string; o: number | null }[]>`
    SELECT demandas_grupo_id AS g, demandas_grupo_nome AS n, demandas_ativo AS a, demandas_numeros AS nums,
      demandas_objetivo_id AS o
    FROM whatsapp WHERE id = 1`;
  return {
    grupo_id: c?.g ?? null,
    grupo_nome: c?.n ?? null,
    ativo: !!c?.a,
    numeros: (c?.nums ?? "").split("\n").filter(Boolean),
    objetivo_id: c?.o ?? null,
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

export async function salvarConfigDemandas(d: { grupo_id: string; ativo: boolean; numeros: string; objetivo_id: number | null }) {
  const sql = db();
  const [w] = await sql<{ grupos: { id: string; nome: string }[] }[]>`SELECT grupos FROM whatsapp WHERE id = 1`;
  const grupo = (w?.grupos ?? []).find((g) => g.id === d.grupo_id) ?? null;
  let objetivo: number | null = null;
  if (d.objetivo_id) {
    const [o] = await sql`SELECT id FROM objetivos WHERE id = ${d.objetivo_id}`;
    objetivo = o ? d.objetivo_id : null;
  }
  if (d.ativo && !grupo) throw new ErroValidacao("Escolha o grupo de demandas");
  if (d.ativo && !objetivo) throw new ErroValidacao("Escolha o objetivo de reserva");
  await sql`UPDATE whatsapp SET demandas_grupo_id = ${grupo?.id ?? null}, demandas_grupo_nome = ${grupo?.nome ?? null},
    demandas_ativo = ${d.ativo}, demandas_numeros = ${normalizarNumeros(d.numeros).join("\n")},
    demandas_objetivo_id = ${objetivo}, atualizado_em = now() WHERE id = 1`;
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
  objetivos: ObjetivoResumo[];
  aberta: { pedido: string; proposta: Proposta } | null; // pedido ainda sem ok, para saber se a mensagem é ajuste
};
export type SaidaIA = Partial<Proposta> & { acao?: "nova" | "ajuste" };
export type LeitorIA = (e: EntradaIA) => Promise<SaidaIA>;

/** Sem chave da Anthropic: monta a tarefa com regras simples (título = começo do texto). */
export const leitorSimples: LeitorIA = async ({ texto, aberta }) => {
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
    objetivo_id: { type: "integer", description: "id do objetivo da lista que mais combina; 0 se nenhum combinar com segurança" },
    peso: { type: "integer", enum: [1, 2, 3], description: "Tamanho: 1 pequeno (horas), 2 médio (1 a 3 dias), 3 grande (mais que isso)" },
    descricao: {
      type: "string",
      description:
        "Em português simples, sem jargão técnico: o que o usuário vê hoje, o que deve mudar e uma linha 'Pronto quando: ...' com o critério de aceite. Use só o que foi dito; não invente detalhes.",
    },
  },
  required: ["acao", "titulo", "tipo", "objetivo_id", "peso", "descricao"],
};

/** Texto enviado à IA: lista de objetivos, pedido em aberto (se houver) e a mensagem nova. */
function promptIA({ texto, objetivos, aberta }: EntradaIA) {
  const lista = objetivos.map((o) => `${o.id} | ${o.area_nome} | ${o.nome}`).join("\n");
  const partes = [
    "Você recebe pedidos de trabalho para o time que desenvolve o ady (app de marketing para pequenos negócios) e monta a tarefa para o painel.",
    `Objetivos do roadmap (id | área | nome):\n${lista}`,
  ];
  if (aberta) {
    partes.push(
      `Pedido em aberto, ainda não confirmado:\n${aberta.pedido}\n\nProposta atual (JSON):\n${JSON.stringify(aberta.proposta)}`,
      "Se a nova mensagem corrige ou complementa esse pedido, devolva acao=ajuste com a proposta inteira já corrigida. Se for outro pedido, acao=nova.",
    );
  }
  partes.push(`Nova mensagem:\n${texto}`);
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
      messages: [{ role: "user", content: promptIA(e) }],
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
      messages: [{ role: "user", content: promptIA(e) }],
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
function leitor(): LeitorIA {
  if (leitorDeTeste) return leitorDeTeste;
  const ia = iaConfigurada();
  return ia === "openrouter" ? leitorOpenRouter : ia === "anthropic" ? leitorClaude : leitorSimples;
}

/** Corrige o que veio da IA: campos faltando, objetivo inexistente, tamanho fora de 1 a 3. */
function arrumar(s: SaidaIA, base: Proposta | null, texto: string, objetivos: ObjetivoResumo[], reserva: number): Proposta {
  const ids = new Set(objetivos.map((o) => o.id));
  const titulo = String(s.titulo ?? base?.titulo ?? "").trim().slice(0, 300) || texto.slice(0, 120);
  const tipo: TipoDemanda = (["funcao", "bug", "ajuste"] as const).includes(s.tipo as TipoDemanda)
    ? (s.tipo as TipoDemanda)
    : (base?.tipo ?? tipoPorPalavras(texto));
  const objetivo = Number(s.objetivo_id);
  const peso = Number(s.peso);
  return {
    titulo,
    tipo,
    objetivo_id: ids.has(objetivo) ? objetivo : base && ids.has(base.objetivo_id) ? base.objetivo_id : reserva,
    peso: [1, 2, 3].includes(peso) ? peso : (base?.peso ?? 2),
    descricao: String(s.descricao ?? base?.descricao ?? texto).trim().slice(0, 10000) || texto,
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

function linkTarefa(id: number) {
  const base = (process.env.APP_URL || "https://roadmap.useady.com.br").replace(/\/$/, "");
  return `${base}/app/tarefas/${id}`;
}

export function textoProposta(p: Proposta, objetivo: ObjetivoResumo | undefined, ajuste: boolean) {
  return [
    `${PREFIXO} *${ajuste ? "Tarefa ajustada" : "Nova tarefa"}*`,
    "",
    `*${p.titulo}*`,
    `${NOME_TIPO[p.tipo]} · tamanho ${NOME_PESO[p.peso]}`,
    `Objetivo: ${objetivo ? `${objetivo.nome} (${objetivo.area_nome})` : "?"}`,
    "",
    p.descricao,
    "",
    "Responda *ok* para criar no quadro, *cancelar* para descartar, ou escreva o que mudar.",
  ].join("\n");
}

const TEXTO_AJUDA = [
  `${PREFIXO} *Como mandar uma demanda*`,
  "",
  "1. Escreva o pedido aqui do seu jeito (função nova, bug ou ajuste).",
  "2. Eu respondo com a tarefa montada.",
  "3. Responda *ok* para criar no quadro, *cancelar* para descartar, ou escreva o que mudar (ex.: \"é na área de Agenda\", \"é grande\").",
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

/** Quem pode mandar demandas: o próprio número conectado e os números liberados na tela. */
function autorizado(cfg: ConfigDemandas, m: MensagemRecebida) {
  return m.deMim || (!!m.numero && cfg.numeros.includes(m.numero));
}

export async function receberMensagem(m: MensagemRecebida): Promise<Resposta> {
  const cfg = await configDemandas();
  if (!cfg.ativo || !cfg.grupo_id || m.grupoId !== cfg.grupo_id || !autorizado(cfg, m)) return { resposta: null };
  const texto = (m.texto ?? "").trim();
  if (texto.startsWith(PREFIXO)) return { resposta: null }; // mensagem do próprio robô
  if (!texto) {
    if (m.midia === "audio") return { resposta: `${PREFIXO} Ainda não entendo áudio. Pode escrever o pedido?` };
    if (m.midia) return { resposta: `${PREFIXO} Para virar tarefa, mande o pedido em texto (pode ser na legenda da imagem).` };
    return { resposta: null };
  }

  const cmd = comando(texto);
  if (AJUDA.has(cmd)) return { resposta: TEXTO_AJUDA };
  const { demanda, citada } = await demandaAlvo(m.citadaId);

  if (CONFIRMA.has(cmd) || CANCELA.has(cmd)) {
    if (!demanda) return { resposta: `${PREFIXO} Não tem pedido esperando confirmação. Mande o pedido que eu monto a tarefa.` };
    if (demanda.status === "criada") return { resposta: `${PREFIXO} Essa já virou tarefa: ${linkTarefa(demanda.tarefa_id ?? 0)}` };
    if (demanda.status === "cancelada") return { resposta: `${PREFIXO} Esse pedido já tinha sido descartado.` };
    if (CANCELA.has(cmd)) {
      await db()`UPDATE demandas SET status = 'cancelada', atualizada_em = now() WHERE id = ${demanda.id}`;
      return { resposta: `${PREFIXO} Descartado: _${demanda.proposta.titulo}_.` };
    }
    return criar(demanda, m.autor);
  }

  // Texto livre: ajuste do pedido em aberto ou pedido novo.
  const objetivos = await objetivosAtivos();
  const reserva = cfg.objetivo_id ?? objetivos[0]?.id;
  if (!reserva) return { resposta: `${PREFIXO} Não há objetivo no painel para receber a tarefa. Cadastre um objetivo primeiro.` };
  const aberta = demanda && demanda.status === "pendente" ? demanda : null;
  const emAberto = aberta ? { pedido: aberta.pedido, proposta: aberta.proposta } : null;
  // Sem IA não dá para saber se texto solto é ajuste: só vale como ajuste quando cita o pedido.
  const l = leitor();
  let saida: SaidaIA;
  try {
    saida = await l({ texto, objetivos, aberta: l === leitorSimples && !citada ? null : emAberto });
  } catch (e) {
    console.error("[demandas] falha ao ler o pedido com a IA:", (e as Error).message);
    saida = await leitorSimples({ texto, objetivos, aberta: citada ? emAberto : null });
  }
  // Mensagem citando o pedido é sempre ajuste dele.
  const ajuste = !!aberta && (citada || saida.acao === "ajuste");
  const proposta = arrumar(saida, ajuste ? aberta!.proposta : null, texto, objetivos, reserva);
  const objetivo = objetivos.find((o) => o.id === proposta.objetivo_id);
  const sql = db();
  let id: number;
  if (ajuste) {
    id = aberta!.id;
    await sql`UPDATE demandas SET proposta = ${sql.json(proposta)}, pedido = ${`${aberta!.pedido}\n\n${m.autor}: ${texto}`},
      atualizada_em = now(), msg_id = NULL WHERE id = ${id}`;
  } else {
    [{ id }] = await sql<{ id: number }[]>`
      INSERT INTO demandas (autor, pedido, proposta) VALUES (${m.autor}, ${`${m.autor}: ${texto}`}, ${sql.json(proposta)})
      RETURNING id`;
  }
  return { resposta: textoProposta(proposta, objetivo, ajuste), demandaId: id };
}

async function criar(d: Demanda, autor: string): Promise<Resposta> {
  const p = d.proposta;
  const descricao = `${p.descricao}\n\n**Tipo:** ${NOME_TIPO[p.tipo] ?? p.tipo}`;
  let tarefaId: number;
  try {
    tarefaId = await criarTarefa({ objetivo_id: p.objetivo_id, titulo: p.titulo, peso: p.peso, descricao });
  } catch (e) {
    if (e instanceof ErroValidacao) return { resposta: `${PREFIXO} Não consegui criar: ${e.message}.` };
    throw e;
  }
  await registrarEvento(tarefaId, autor || "WhatsApp", "registro", `Pedido recebido pelo WhatsApp:\n\n${d.pedido}`);
  await db()`UPDATE demandas SET status = 'criada', tarefa_id = ${tarefaId}, atualizada_em = now() WHERE id = ${d.id}`;
  const [o] = await db()<{ nome: string }[]>`SELECT nome FROM objetivos WHERE id = ${p.objetivo_id}`;
  const outras = await pendentesAlem(d.id);
  return {
    resposta: [
      `${PREFIXO} ✅ Criada no quadro: *${p.titulo}*`,
      `Objetivo: ${o?.nome ?? "?"}`,
      linkTarefa(tarefaId),
      ...(outras ? ["", `Ainda ${outras === 1 ? "tem 1 pedido esperando" : `tem ${outras} pedidos esperando`} confirmação.`] : []),
    ].join("\n"),
  };
}

/** O worker avisa qual mensagem do WhatsApp levou a proposta, para o "ok" citando funcionar. */
export async function marcarMensagemDaDemanda(id: number, msgId: string) {
  await db()`UPDATE demandas SET msg_id = ${msgId} WHERE id = ${id}`;
}

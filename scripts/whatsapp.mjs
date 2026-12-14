// Worker do WhatsApp: mantém a conexão (Baileys), mostra o QR na tela do painel, manda o resumo
// do roadmap para o grupo dos diretores a cada 3 dias úteis, repassa ao app as mensagens do grupo de demandas
// e manda no grupo dos sócios o resumo das Anotações do Gemini da semanal.
// No grupo dos sócios também atende "decidir: pergunta" (parecer da decisão, POST /api/interno/decisao).
// Roda no mesmo container, iniciado por start.mjs.
//
// Fala com o app por dois caminhos:
//  - banco (tabela whatsapp): estado da conexão, QR, grupos e configuração escolhida na tela;
//  - HTTP só em 127.0.0.1 (WA_PORT): comandos da tela (conectar, desconectar, atualizar grupos, enviar agora).
// O texto do resumo é montado pelo app (GET /api/interno/resumo) e a conversa das demandas é decidida pelo app
// (POST /api/interno/demanda). Mensagens de outros grupos e conversas são ignoradas sem serem lidas.
import { createHmac } from "node:crypto";
import http from "node:http";
import postgres from "postgres";
import pino from "pino";
import QRCode from "qrcode";
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  fetchLatestWaWebVersion,
  downloadMediaMessage,
  initAuthCreds,
  proto,
} from "@whiskeysockets/baileys";

const url = process.env.DATABASE_URL;
const segredo = process.env.SESSION_SECRET;
const PORTA_APP = Number(process.env.PORT || 3000);
const PORTA_WA = Number(process.env.WA_PORT || 3100);
if (!url || !segredo) {
  console.error("[whatsapp] DATABASE_URL e SESSION_SECRET são obrigatórios");
  process.exit(1);
}
const TOKEN = createHmac("sha256", segredo).update("whatsapp-interno").digest("hex");
const sql = postgres(url, { max: 3, onnotice: () => {} });
const logger = pino({ level: process.env.WA_LOG || "warn" });
const log = (...a) => console.log("[whatsapp]", ...a);

// ---------- sessão no banco ----------

async function ler(chave) {
  const [r] = await sql`SELECT valor FROM whatsapp_auth WHERE chave = ${chave}`;
  return r ? JSON.parse(r.valor, BufferJSON.reviver) : null;
}
async function gravar(chave, valor) {
  const v = JSON.stringify(valor, BufferJSON.replacer);
  await sql`INSERT INTO whatsapp_auth (chave, valor) VALUES (${chave}, ${v})
            ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`;
}
async function apagar(chave) {
  await sql`DELETE FROM whatsapp_auth WHERE chave = ${chave}`;
}

/**
 * Há sessão salva (o QR já foi lido)? O Baileys só marca creds.registered no login por código de pareamento;
 * no login por QR fica false para sempre, e o worker não reconectava depois de um deploy ou reinício.
 * O "me" (número conectado) é gravado nos dois jeitos.
 */
const sessaoSalva = (creds) => !!(creds?.registered || creds?.me?.id);

async function estadoAuth() {
  const creds = (await ler("creds")) || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (tipo, ids) => {
          const out = {};
          await Promise.all(
            ids.map(async (id) => {
              let v = await ler(`${tipo}-${id}`);
              if (tipo === "app-state-sync-key" && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
              out[id] = v;
            }),
          );
          return out;
        },
        set: async (dados) => {
          const tarefas = [];
          for (const tipo in dados) {
            for (const id in dados[tipo]) {
              const v = dados[tipo][id];
              tarefas.push(v ? gravar(`${tipo}-${id}`, v) : apagar(`${tipo}-${id}`));
            }
          }
          await Promise.all(tarefas);
        },
      },
    },
    salvar: () => gravar("creds", creds),
    registrado: sessaoSalva(creds),
  };
}

async function marcar(campos) {
  await sql`UPDATE whatsapp SET ${sql(campos)}, atualizado_em = now() WHERE id = 1`;
}

// ---------- conexão ----------

let sock = null;
let querConectado = false;
let tentativas = 0;
let qrGerado = false; // algum QR apareceu desde o último clique em Conectar?
let versaoWA = null;
let versaoLidaEm = 0;

/** Versão atual do WhatsApp Web. A que vem no Baileys envelhece e o WhatsApp passa a recusar a conexão (erro 405). */
async function versaoAtual() {
  if (versaoWA && Date.now() - versaoLidaEm < 6 * 3600 * 1000) return versaoWA;
  try {
    const r = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10000) });
    if (r?.version) {
      versaoWA = r.version;
      versaoLidaEm = Date.now();
      log("versão do WhatsApp Web", versaoWA.join("."), r.isLatest ? "" : "(padrão do Baileys)");
    }
  } catch (e) {
    log("não consegui ler a versão do WhatsApp Web:", e.message);
  }
  return versaoWA;
}

async function conectar() {
  querConectado = true;
  if (sock) return;
  const auth = await estadoAuth();
  if (!auth.registrado) await marcar({ status: "aguardando_qr", qr: null, erro: null });
  log(auth.registrado ? "reconectando sessão salva" : "nova conexão, aguardando QR");
  const version = await versaoAtual();
  const s = makeWASocket({
    ...(version ? { version } : {}),
    auth: auth.state,
    logger,
    browser: Browsers.ubuntu("ady roadmap"),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    // Recebe só o pacote inicial (traz o mapa de LIDs, sem ele a sessão fica instável) e os nomes; nada de histórico de conversas.
    shouldSyncHistoryMessage: ({ syncType }) =>
      syncType === proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP || syncType === proto.HistorySync.HistorySyncType.PUSH_NAME,
    generateHighQualityLinkPreview: false,
  });
  sock = s;
  s.ev.on("creds.update", auth.salvar);
  s.ev.on("messages.upsert", ({ messages }) => {
    for (const m of messages) {
      fila = fila.then(() => tratarMensagem(s, m)).catch((e) => log("erro ao tratar mensagem:", e.message));
    }
  });
  s.ev.on("connection.update", async (u) => {
    try {
      if (u.qr) {
        qrGerado = true;
        await marcar({ status: "aguardando_qr", qr: await QRCode.toDataURL(u.qr, { margin: 1, width: 320 }) });
      }
      if (u.connection === "open") {
        tentativas = 0;
        const numero = (s.user?.id ?? "").split(":")[0].split("@")[0];
        await marcar({ status: "conectado", qr: null, numero, erro: null });
        log("conectado", numero);
        await atualizarGrupos();
      }
      if (u.connection === "close") {
        if (sock === s) sock = null;
        const codigo = u.lastDisconnect?.error?.output?.statusCode;
        log(`conexão fechada (código ${codigo}): ${u.lastDisconnect?.error?.message ?? ""}`);
        if (codigo === 405) versaoLidaEm = 0; // versão recusada: lê de novo na próxima tentativa
        if (codigo === DisconnectReason.loggedOut) {
          log("sessão encerrada no celular; limpando");
          await sql`DELETE FROM whatsapp_auth`;
          await marcar({ status: "desconectado", qr: null, numero: null, erro: "A conexão foi encerrada pelo celular. Conecte de novo." });
          querConectado = false;
          return;
        }
        if (!querConectado) {
          await marcar({ status: "desconectado", qr: null });
          return;
        }
        // QR expirado sem leitura várias vezes: para de tentar e espera novo clique em Conectar.
        tentativas++;
        if (!auth.registrado && tentativas > 4) {
          log("QR não foi lido; parando");
          querConectado = false;
          tentativas = 0;
          await marcar({
            status: "desconectado",
            qr: null,
            erro: codigo === 408
              ? "Não consegui falar com os servidores do WhatsApp. Tente de novo em alguns minutos."
              : codigo === 405
                ? "O WhatsApp recusou a conexão antes de gerar o QR (código 405). Tente de novo em alguns minutos."
                : qrGerado
                  ? "O QR code expirou sem ser lido. Clique em Conectar para gerar outro."
                  : `O WhatsApp fechou a conexão antes de gerar o QR (código ${codigo ?? "?"}). Tente de novo em alguns minutos.`,
          });
          return;
        }
        const espera = Math.min(60, 3 * tentativas) * 1000;
        log(`conexão caiu (código ${codigo}); tentando de novo em ${espera / 1000}s`);
        setTimeout(() => conectar().catch((e) => log("erro ao reconectar", e.message)), espera);
      }
    } catch (e) {
      log("erro no connection.update", e.message);
    }
  });
}

async function desconectar() {
  querConectado = false;
  const s = sock;
  sock = null;
  if (s) await s.logout().catch(() => s.end(undefined));
  await sql`DELETE FROM whatsapp_auth`;
  await marcar({ status: "desconectado", qr: null, numero: null, grupos: sql.json([]) });
}

async function atualizarGrupos() {
  if (!sock) throw new Error("WhatsApp não está conectado");
  const todos = await sock.groupFetchAllParticipating();
  const grupos = Object.values(todos)
    .map((g) => ({ id: g.id, nome: g.subject || g.id }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  await marcar({ grupos: sql.json(grupos) });
  return grupos.length;
}

// ---------- envio ----------

/** Data de corte: do último envio que deu certo (inclui o próprio dia) ou 3 dias úteis atrás. */
async function desdeAgora() {
  const [r] = await sql`
    SELECT COALESCE(
      (SELECT max((enviado_em AT TIME ZONE 'America/Sao_Paulo')::date) - 1 FROM whatsapp_envios WHERE ok),
      (SELECT d FROM generate_series(hoje() - 10, hoje() - 1, interval '1 day') AS g(d)
        WHERE dias_uteis(d::date, hoje()) = 3 ORDER BY d DESC LIMIT 1)::date
    )::text AS desde`;
  return r.desde;
}

async function enviar(manual) {
  const [cfg] = await sql`SELECT grupo_id FROM whatsapp WHERE id = 1`;
  if (!sock) throw new Error("WhatsApp não está conectado");
  if (!cfg?.grupo_id) throw new Error("Escolha o grupo dos diretores antes de enviar");
  const desde = await desdeAgora();
  const r = await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/resumo?desde=${desde}`, {
    headers: { "x-interno": TOKEN },
  });
  if (!r.ok) throw new Error(`Não consegui montar o resumo (HTTP ${r.status})`);
  const { texto } = await r.json();
  try {
    await sock.sendMessage(cfg.grupo_id, { text: texto });
    await sql`INSERT INTO whatsapp_envios (desde, texto, ok, manual) VALUES (${desde}, ${texto}, true, ${manual})`;
    log(manual ? "resumo enviado (manual)" : "resumo enviado (automático)");
  } catch (e) {
    await sql`INSERT INTO whatsapp_envios (desde, texto, ok, erro, manual) VALUES (${desde}, ${texto}, false, ${e.message}, ${manual})`;
    throw e;
  }
}

/** Automático: dia útil, depois da hora marcada, e 3 dias úteis desde o último envio que deu certo. */
async function talvezEnviar() {
  const [c] = await sql`
    SELECT w.ativo, w.grupo_id, w.status,
      extract(isodow FROM hoje()) < 6 AS dia_util,
      extract(hour FROM now() AT TIME ZONE 'America/Sao_Paulo') >= w.hora AS passou_hora,
      (SELECT max((enviado_em AT TIME ZONE 'America/Sao_Paulo')::date) FROM whatsapp_envios WHERE ok AND NOT manual) AS ultimo_auto,
      (SELECT max((enviado_em AT TIME ZONE 'America/Sao_Paulo')::date) FROM whatsapp_envios WHERE ok) AS ultimo,
      (SELECT count(*) FROM whatsapp_envios WHERE NOT ok AND (enviado_em AT TIME ZONE 'America/Sao_Paulo')::date = hoje())::int AS falhas_hoje
    FROM whatsapp w WHERE w.id = 1`;
  if (!c?.ativo || !c.grupo_id || c.status !== "conectado" || !sock || !c.dia_util || !c.passou_hora) return;
  if (c.falhas_hoje >= 3) return;
  if (c.ultimo) {
    const [{ n }] = await sql`SELECT dias_uteis(${c.ultimo}::date, hoje()) AS n`;
    if (n < 3) return;
  }
  await enviar(false).catch((e) => log("falha no envio automático:", e.message));
}

// ---------- demandas (grupo onde o Rafael manda pedidos) ----------

let fila = Promise.resolve(); // uma mensagem por vez, para o "ok" não passar na frente do pedido
const enviadasPeloRobo = new Set();
const respostasRecentes = [];
const recentesDoGrupo = new Map(); // id → mensagem, para a resposta juntada citar a última mensagem do pedido
let cfgDemandas = { grupo: null, lidoEm: 0 };

let cfgSocios = { grupo: null, lidoEm: 0 };
/** Grupo dos sócios (o mesmo da semanal): lá o robô só lê mensagens que começam com "decidir". */
async function grupoSocios() {
  if (Date.now() - cfgSocios.lidoEm > 30000) {
    const [c] = await sql`SELECT reunioes_grupo_id FROM whatsapp WHERE id = 1`;
    cfgSocios = { grupo: c?.reunioes_grupo_id ?? null, lidoEm: Date.now() };
  }
  return cfgSocios.grupo;
}

async function grupoDemandas() {
  if (Date.now() - cfgDemandas.lidoEm > 30000) {
    const [c] = await sql`SELECT demandas_grupo_id, demandas_ativo FROM whatsapp WHERE id = 1`;
    cfgDemandas = { grupo: c?.demandas_ativo ? c.demandas_grupo_id : null, lidoEm: Date.now() };
  }
  return cfgDemandas.grupo;
}

const LIMITE_AUDIO = 20 * 1024 * 1024;
const LIMITE_IMAGEM = 5 * 1024 * 1024;

/** Texto, mensagem citada e tipo de mídia. null = não é mensagem de gente (reação, aviso do sistema…). */
function conteudo(msg) {
  let m = msg.message;
  if (!m) return null;
  m = m.ephemeralMessage?.message ?? m.viewOnceMessageV2?.message ?? m.viewOnceMessage?.message ?? m.documentWithCaptionMessage?.message ?? m;
  const texto =
    m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.videoMessage?.caption ?? m.documentMessage?.caption ?? "";
  const ctx = m.extendedTextMessage?.contextInfo ?? m.imageMessage?.contextInfo ?? m.videoMessage?.contextInfo ?? m.documentMessage?.contextInfo;
  const ctxAudio = m.audioMessage?.contextInfo;
  const midia = m.audioMessage ? "audio" : m.imageMessage ? "imagem" : m.videoMessage || m.documentMessage || m.stickerMessage ? "outra" : null;
  if (!texto && !midia) return null;
  // Áudio e imagem são baixados e lidos pelo app (transcrição e IA que enxerga a imagem).
  const info = m.audioMessage ?? m.imageMessage;
  const baixar = midia === "audio" || midia === "imagem"
    ? { tipo: midia, mime: info.mimetype || (midia === "audio" ? "audio/ogg" : "image/jpeg"), tamanho: Number(info.fileLength ?? 0) }
    : null;
  return { texto, citadaId: (ctx ?? ctxAudio)?.stanzaId ?? null, midia, baixar };
}

/** Baixa o áudio ou a imagem da mensagem. null quando passa do limite ou o download falha (o app avisa no grupo). */
async function baixarMidia(s, m, b) {
  const limite = b.tipo === "audio" ? LIMITE_AUDIO : LIMITE_IMAGEM;
  if (b.tamanho > limite) return null;
  try {
    const buf = await downloadMediaMessage(m, "buffer", {}, { logger, reuploadRequest: s.updateMediaMessage });
    if (!buf?.length || buf.length > limite) return null;
    return { tipo: b.tipo, mime: b.mime, base64: buf.toString("base64") };
  } catch (e) {
    log(`não consegui baixar ${b.tipo}:`, e.message);
    return null;
  }
}

const soNumero = (jid) => (jid ?? "").split("@")[0].split(":")[0].replace(/\D/g, "");

/**
 * Número de telefone de quem mandou. Em grupo o WhatsApp costuma mandar o autor como LID (id interno, "...@lid");
 * o telefone vem em participantAlt, ou é buscado no mapa de LIDs da sessão.
 */
async function numeroDoAutor(s, m) {
  if (m.key.fromMe) return soNumero(s.user?.id);
  const k = m.key;
  const pn = [k.participant, k.participantAlt, k.participantPn].find((j) => j?.endsWith("@s.whatsapp.net"));
  if (pn) return soNumero(pn);
  const lid = [k.participant, k.participantAlt].find((j) => j?.endsWith("@lid"));
  if (lid) {
    try {
      const achado = await s.signalRepository?.lidMapping?.getPNForLID(lid);
      if (achado) return soNumero(achado);
    } catch (e) {
      log("não consegui achar o número do LID", lid, e.message);
    }
    log("autor sem número de telefone (só LID)", lid);
  }
  return "";
}

async function tratarMensagem(s, m) {
  const jid = m.key?.remoteJid;
  if (!jid || !m.key.id || enviadasPeloRobo.has(m.key.id)) return;
  if (jid === (await grupoSocios()) && jid !== (await grupoDemandas())) return tratarDecisao(s, m, jid);
  const grupo = await grupoDemandas();
  if (!grupo || jid !== grupo) return;
  // Só mensagens novas (ao reconectar o WhatsApp pode reenviar mensagens antigas).
  if (Number(m.messageTimestamp ?? 0) < Date.now() / 1000 - 600) return;
  const c = conteudo(m);
  if (!c) return;
  const [nova] = await sql`INSERT INTO whatsapp_recebidas (msg_id) VALUES (${m.key.id}) ON CONFLICT DO NOTHING RETURNING msg_id`;
  if (!nova) return;

  recentesDoGrupo.set(m.key.id, m);
  if (recentesDoGrupo.size > 200) recentesDoGrupo.delete(recentesDoGrupo.keys().next().value);

  const numero = await numeroDoAutor(s, m);
  const arquivo = c.baixar ? await baixarMidia(s, m, c.baixar) : null;
  const r = await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/demanda`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: JSON.stringify({
      grupoId: jid,
      texto: c.texto,
      citadaId: c.citadaId,
      mensagemId: m.key.id,
      midia: c.midia,
      arquivo,
      autor: m.pushName || numero,
      numero,
      deMim: !!m.key.fromMe,
    }),
    signal: AbortSignal.timeout(180000), // transcrição + leitura pela IA
  });
  if (!r.ok) throw new Error(`app respondeu ${r.status} à demanda`);
  const { resposta, demandaId, reagir } = await r.json();
  if (sock !== s) return;
  // Pedido guardado para juntar com as próximas mensagens: só uma reação na primeira, sem escrever no grupo.
  if (reagir) await s.sendMessage(jid, { react: { text: reagir, key: m.key } }).catch((e) => log("não consegui reagir:", e.message));
  if (resposta) await responder(s, jid, resposta, demandaId, m);
}

// ---------- decisões do board (grupo dos sócios) ----------

const LIMITE_PDF = 15 * 1024 * 1024;

async function tratarDecisao(s, m, jid) {
  if (Number(m.messageTimestamp ?? 0) < Date.now() / 1000 - 600) return;
  const c = conteudo(m);
  if (!c || !/^\s*decidir\b/i.test(c.texto)) return; // o resto da conversa dos sócios nem é lido
  const [nova] = await sql`INSERT INTO whatsapp_recebidas (msg_id) VALUES (${m.key.id}) ON CONFLICT DO NOTHING RETURNING msg_id`;
  if (!nova) return;
  let arquivo = null;
  if (c.baixar?.tipo === "imagem") arquivo = await baixarMidia(s, m, c.baixar);
  const doc = (m.message?.documentWithCaptionMessage?.message ?? m.message)?.documentMessage;
  if (doc && doc.mimetype === "application/pdf" && Number(doc.fileLength ?? 0) <= LIMITE_PDF) {
    try {
      const buf = await downloadMediaMessage(m, "buffer", {}, { logger, reuploadRequest: s.updateMediaMessage });
      if (buf?.length && buf.length <= LIMITE_PDF) arquivo = { mime: "application/pdf", base64: buf.toString("base64"), nome: doc.fileName };
    } catch (e) {
      log("não consegui baixar o PDF da decisão:", e.message);
    }
  }
  decisoesRecentes.set(m.key.id, m);
  if (decisoesRecentes.size > 50) decisoesRecentes.delete(decisoesRecentes.keys().next().value);
  const r = await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/decisao`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ grupoId: jid, texto: c.texto, autor: m.pushName || "", msgId: m.key.id, arquivo }),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`app respondeu ${r.status} à decisão`);
  const { resposta } = await r.json();
  if (resposta && sock === s) await responder(s, jid, resposta, null, m);
}

/** A cada minuto: parecer pronto vai para o grupo dos sócios, citando o pedido quando ainda está na memória. */
async function avisarDecisoes() {
  const s = sock;
  if (!s || !s.user) return;
  const r = await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/decisao`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ processar: true }),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`app respondeu ${r.status} ao aviso de decisão`);
  const { envio } = await r.json();
  if (!envio || sock !== s) return;
  let ok = true;
  try {
    const citada = envio.msgId ? decisoesRecentes.get(envio.msgId) : null;
    const enviada = await s.sendMessage(envio.grupoId, { text: envio.texto }, citada ? { quoted: citada } : {});
    if (enviada?.key?.id) enviadasPeloRobo.add(enviada.key.id);
  } catch (e) {
    ok = false;
    log("falha ao avisar a decisão:", e.message);
  }
  await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/decisao`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ id: envio.id, ok }),
  });
}
const decisoesRecentes = new Map(); // id do pedido → mensagem (para citar quando o parecer chegar)

/** A cada 30 s o app vê se as mensagens guardadas já esperaram o bastante e devolve a proposta juntada. */
async function processarGuardadas() {
  const s = sock;
  if (!s || !s.user) return;
  const grupo = await grupoDemandas();
  if (!grupo) return;
  const r = await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/demanda`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ processar: true }),
    signal: AbortSignal.timeout(180000), // leitura pela IA
  });
  if (!r.ok) throw new Error(`app respondeu ${r.status} ao juntar as mensagens`);
  const { resposta, demandaId, citar } = await r.json();
  if (resposta && sock === s) await responder(s, grupo, resposta, demandaId, citar ? recentesDoGrupo.get(citar) : null);
}

async function responder(s, jid, resposta, demandaId, citada) {
  // Freio de segurança: no máximo 30 respostas a cada 10 minutos.
  const agora = Date.now();
  while (respostasRecentes.length && respostasRecentes[0] < agora - 600000) respostasRecentes.shift();
  if (respostasRecentes.length >= 30) return log("muitas respostas seguidas no grupo de demandas; segurando");
  respostasRecentes.push(agora);

  const enviada = await s.sendMessage(jid, { text: resposta }, citada ? { quoted: citada } : {});
  if (enviada?.key?.id) {
    enviadasPeloRobo.add(enviada.key.id);
    if (enviadasPeloRobo.size > 500) enviadasPeloRobo.delete(enviadasPeloRobo.values().next().value);
    if (demandaId) {
      await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/demanda`, {
        method: "POST",
        headers: { "x-interno": TOKEN, "content-type": "application/json" },
        body: JSON.stringify({ demandaId, msgId: enviada.key.id }),
      });
    }
  }
}

// ---------- semanal dos sócios (Anotações do Gemini) ----------

/** A cada minuto o app faz o resumo que faltar e devolve a próxima reunião liberada para o grupo dos sócios. */
async function enviarReunioes() {
  const s = sock;
  if (!s || !s.user) return;
  const r = await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/reuniao`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(180000), // resumo pela IA
  });
  if (!r.ok) throw new Error(`app respondeu ${r.status} à reunião`);
  const { envio } = await r.json();
  if (!envio || sock !== s) return;
  let resultado = { id: envio.id, ok: true };
  try {
    await s.sendMessage(envio.grupoId, { text: envio.texto });
    log("anotações da reunião enviadas", envio.id);
  } catch (e) {
    resultado = { id: envio.id, ok: false, erro: e.message };
    log("falha ao enviar a reunião:", e.message);
  }
  await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/reuniao`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: JSON.stringify(resultado),
  });
}

// ---------- teste automático em produção ----------

/** A cada minuto: falha no teste em produção vira um aviso no grupo de demandas (o do Rafael). */
async function avisarProducao() {
  const s = sock;
  if (!s || !s.user) return;
  const r = await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/aviso-producao`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`app respondeu ${r.status} ao aviso de produção`);
  const { envio } = await r.json();
  if (!envio || sock !== s) return;
  let ok = true;
  try {
    const enviada = await s.sendMessage(envio.grupoId, { text: envio.texto });
    if (enviada?.key?.id) enviadasPeloRobo.add(enviada.key.id);
    log("aviso de teste em produção enviado", envio.ids.join(","));
  } catch (e) {
    ok = false;
    log("falha ao avisar o teste em produção:", e.message);
  }
  await fetch(`http://127.0.0.1:${PORTA_APP}/api/interno/aviso-producao`, {
    method: "POST",
    headers: { "x-interno": TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ ids: envio.ids, ok }),
  });
}

// ---------- comandos da tela ----------

const COMANDOS = {
  "/conectar": async () => {
    tentativas = 0;
    qrGerado = false;
    await conectar();
  },
  "/desconectar": desconectar,
  "/grupos": async () => ({ grupos: await atualizarGrupos() }),
  "/enviar": () => enviar(true),
};

http
  .createServer(async (req, res) => {
    const responder = (status, corpo) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(corpo));
    };
    if (req.headers["x-interno"] !== TOKEN) return responder(401, { erro: "não autorizado" });
    const fn = req.method === "POST" && COMANDOS[req.url ?? ""];
    if (!fn) return responder(404, { erro: "comando desconhecido" });
    try {
      responder(200, (await fn()) ?? { ok: true });
    } catch (e) {
      responder(400, { erro: e.message });
    }
  })
  .listen(PORTA_WA, "127.0.0.1", () => log(`ouvindo comandos em 127.0.0.1:${PORTA_WA}`));

// ---------- início ----------

// Só reconecta sozinho se já houve leitura do QR (sessão registrada).
if (sessaoSalva(await ler("creds"))) {
  await conectar().catch((e) => log("erro ao conectar", e.message));
} else {
  await marcar({ status: "desconectado", qr: null });
}
setInterval(() => talvezEnviar().catch((e) => log("erro no agendador", e.message)), 5 * 60 * 1000);
// Na mesma fila das mensagens, para não juntar o pedido enquanto uma mensagem dele ainda está sendo lida.
setInterval(() => {
  fila = fila.then(processarGuardadas).catch((e) => log("erro ao juntar mensagens do grupo:", e.message));
}, 30 * 1000);
let reunioesRodando = false;
setInterval(() => {
  if (reunioesRodando) return;
  reunioesRodando = true;
  enviarReunioes()
    .catch((e) => log("erro nas anotações da reunião:", e.message))
    .finally(() => (reunioesRodando = false));
}, 60 * 1000);
let decisoesRodando = false;
setInterval(() => {
  if (decisoesRodando) return;
  decisoesRodando = true;
  avisarDecisoes()
    .catch((e) => log("erro no aviso de decisão:", e.message))
    .finally(() => (decisoesRodando = false));
}, 60 * 1000);
let producaoRodando = false;
setInterval(() => {
  if (producaoRodando) return;
  producaoRodando = true;
  avisarProducao()
    .catch((e) => log("erro no aviso de produção:", e.message))
    .finally(() => (producaoRodando = false));
}, 60 * 1000);
setInterval(() => sql`DELETE FROM whatsapp_recebidas WHERE recebida_em < now() - interval '7 days'`.catch(() => {}), 6 * 3600 * 1000);
setTimeout(() => talvezEnviar().catch(() => {}), 60 * 1000);

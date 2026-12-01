// Usado só pelo worker do WhatsApp (mesmo container): recebe uma mensagem do grupo de demandas e devolve a resposta
// (quase sempre nenhuma: o pedido é guardado e respondido de uma vez na rodada de "processar").
import { NextResponse } from "next/server";
import { marcarMensagemDaDemanda, processarGuardadas, receberMensagem, type ArquivoMidia, type MensagemRecebida } from "@/lib/demandas";
import { pedidoInternoValido } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!pedidoInternoValido(req)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const corpo = (await req.json().catch(() => null)) as
    | (Partial<MensagemRecebida> & { demandaId?: number; msgId?: string; processar?: boolean })
    | null;
  if (!corpo) return NextResponse.json({ erro: "corpo inválido" }, { status: 400 });
  // Rodada do worker (a cada 30 s): junta as mensagens guardadas que já esperaram o bastante.
  if (corpo.processar === true) return NextResponse.json(await processarGuardadas());
  // Segundo passo: o worker conta qual mensagem levou a proposta.
  if (corpo.demandaId && corpo.msgId) {
    await marcarMensagemDaDemanda(Number(corpo.demandaId), String(corpo.msgId));
    return NextResponse.json({ ok: true });
  }
  const r = await receberMensagem({
    grupoId: String(corpo.grupoId ?? ""),
    texto: String(corpo.texto ?? ""),
    autor: String(corpo.autor ?? "").slice(0, 60) || String(corpo.numero ?? "WhatsApp"),
    numero: String(corpo.numero ?? "").replace(/\D/g, ""),
    deMim: corpo.deMim === true,
    citadaId: corpo.citadaId ? String(corpo.citadaId) : null,
    mensagemId: corpo.mensagemId ? String(corpo.mensagemId) : null,
    midia: corpo.midia === "audio" || corpo.midia === "imagem" || corpo.midia === "outra" ? corpo.midia : null,
    arquivo: arquivoValido(corpo.arquivo),
  });
  return NextResponse.json(r);
}

/** Áudio ou imagem baixados pelo worker (base64). Qualquer outra coisa é ignorada. */
function arquivoValido(a: unknown): ArquivoMidia | null {
  if (!a || typeof a !== "object") return null;
  const { tipo, mime, base64 } = a as Record<string, unknown>;
  if ((tipo !== "audio" && tipo !== "imagem") || typeof mime !== "string" || typeof base64 !== "string" || !base64) return null;
  return { tipo, mime: mime.slice(0, 100), base64 };
}

// Usado só pelo worker do WhatsApp (mesmo container): recebe uma mensagem do grupo de demandas e devolve a resposta.
import { NextResponse } from "next/server";
import { marcarMensagemDaDemanda, receberMensagem, type MensagemRecebida } from "@/lib/demandas";
import { pedidoInternoValido } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!pedidoInternoValido(req)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const corpo = (await req.json().catch(() => null)) as (Partial<MensagemRecebida> & { demandaId?: number; msgId?: string }) | null;
  if (!corpo) return NextResponse.json({ erro: "corpo inválido" }, { status: 400 });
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
    midia: corpo.midia === "audio" || corpo.midia === "outra" ? corpo.midia : null,
  });
  return NextResponse.json(r);
}

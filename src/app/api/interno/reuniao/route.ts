// Usado só pelo worker do WhatsApp (mesmo container): resumo da semanal dos sócios e resultado do envio.
import { NextResponse } from "next/server";
import { proximoPasso, registrarEnvioReuniao } from "@/lib/reunioes";
import { pedidoInternoValido } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!pedidoInternoValido(req)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const corpo = (await req.json().catch(() => ({}))) as { id?: number; ok?: boolean; erro?: string };
  if (typeof corpo.id === "number") {
    await registrarEnvioReuniao(corpo.id, !!corpo.ok, corpo.erro);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ envio: await proximoPasso() });
}

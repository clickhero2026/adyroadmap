// Usado só pelo worker do WhatsApp (mesmo container): aviso de falha no teste em produção e resultado do envio.
import { NextResponse } from "next/server";
import { marcarAvisoProducao, proximoAvisoProducao } from "@/lib/dados";
import { pedidoInternoValido } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!pedidoInternoValido(req)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const corpo = (await req.json().catch(() => ({}))) as { ids?: unknown; ok?: unknown };
  if (Array.isArray(corpo.ids)) {
    const ids = corpo.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    await marcarAvisoProducao(ids, corpo.ok === true);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ envio: await proximoAvisoProducao() });
}

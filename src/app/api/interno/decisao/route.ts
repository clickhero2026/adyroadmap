// Usado só pelo worker do WhatsApp (mesmo container), para o grupo dos sócios:
//   {grupoId, texto, autor, msgId, arquivo?} → pedido "decidir:"; devolve {resposta}.
//   {processar: true} → próximo parecer pronto para avisar no grupo ({envio} ou {envio: null}).
//   {id, ok} → o worker conta se o aviso foi enviado.
import { NextResponse } from "next/server";
import { marcarAvisoDecisao, proximoAvisoDecisao, receberDecisaoWhatsApp } from "@/lib/decisoes";
import { pedidoInternoValido } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!pedidoInternoValido(req)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const c = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return NextResponse.json({ erro: "corpo inválido" }, { status: 400 });
  if (c.processar === true) return NextResponse.json({ envio: await proximoAvisoDecisao() });
  if (typeof c.id === "number") {
    await marcarAvisoDecisao(c.id, c.ok === true);
    return NextResponse.json({ ok: true });
  }
  const a = c.arquivo as { mime?: unknown; base64?: unknown; nome?: unknown } | null | undefined;
  const arquivo =
    a && typeof a.mime === "string" && typeof a.base64 === "string" && a.base64
      ? { mime: a.mime.slice(0, 100), base64: a.base64, nome: typeof a.nome === "string" ? a.nome : undefined }
      : null;
  return NextResponse.json(
    await receberDecisaoWhatsApp({
      grupoId: String(c.grupoId ?? ""),
      texto: String(c.texto ?? ""),
      autor: String(c.autor ?? "").slice(0, 60),
      msgId: c.msgId ? String(c.msgId) : null,
      arquivo,
    }),
  );
}

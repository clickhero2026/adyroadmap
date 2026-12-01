// GET /app/anexos/:id: abre o anexo (PDF ou imagem) para quem está logado como admin.
import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { buscarAnexo } from "@/lib/dados";
import { respostaAnexo } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u || u.papel !== "admin") return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const a = await buscarAnexo(Number((await ctx.params).id));
  if (!a) return NextResponse.json({ erro: "não encontrado" }, { status: 404 });
  return respostaAnexo(a, req);
}

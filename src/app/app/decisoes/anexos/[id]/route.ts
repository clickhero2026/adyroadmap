// GET /app/decisoes/anexos/:id: abre um material de decisão para quem está logado (admin ou diretor).
import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { buscarAnexoDecisao } from "@/lib/decisoes";
import { respostaAnexo } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await usuarioAtual())) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const a = await buscarAnexoDecisao(Number((await ctx.params).id));
  if (!a) return NextResponse.json({ erro: "não encontrado" }, { status: 404 });
  return respostaAnexo(a, req);
}

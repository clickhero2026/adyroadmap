// GET /api/agentes/decisoes/anexos/:id: arquivo de um material de decisão (para o orquestrador).
import { NextResponse } from "next/server";
import { buscarAnexoDecisao } from "@/lib/decisoes";
import { respostaAnexo, rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaAgentes(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const a = await buscarAnexoDecisao(Number((await ctx.params).id));
  if (!a) return NextResponse.json({ erro: "não encontrado" }, { status: 404 });
  return respostaAnexo(a, req);
});

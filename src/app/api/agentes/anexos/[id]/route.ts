// GET /api/agentes/anexos/:id: o arquivo de um anexo, para o orquestrador baixar e mostrar aos agentes.
import { NextResponse } from "next/server";
import { buscarAnexo } from "@/lib/dados";
import { respostaAnexo, rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaAgentes(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const a = await buscarAnexo(Number((await ctx.params).id));
  return a ? respostaAnexo(a, req) : NextResponse.json({ erro: "não encontrado" }, { status: 404 });
});

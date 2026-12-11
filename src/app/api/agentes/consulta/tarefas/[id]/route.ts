// GET /api/agentes/consulta/tarefas/:id: a tarefa inteira (descrição, histórico, principal e subtarefas), só leitura.
import { NextResponse } from "next/server";
import { consultarTarefa } from "@/lib/dados";
import { rotaConsulta } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = rotaConsulta(async (_req, ctx: Ctx) => {
  const r = await consultarTarefa(Number((await ctx.params).id));
  return r ?? NextResponse.json({ erro: "não encontrada" }, { status: 404 });
});

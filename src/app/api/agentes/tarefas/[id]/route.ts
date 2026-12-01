// GET /api/agentes/tarefas/:id: tarefa com histórico e anexos (cada anexo tem url para baixar com o mesmo token).
// PATCH /api/agentes/tarefas/:id: { etapa, agente?, link?, texto?, autor? } muda a etapa no time.
import { NextResponse } from "next/server";
import { buscarTarefa, etapaPeloAgente, listarAnexos, listarEventos } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function comHistorico(id: number) {
  const t = await buscarTarefa(id);
  return t ? { tarefa: { ...t, eventos: await listarEventos(id), anexos: await listarAnexos(id) } } : null;
}

export const GET = rotaAgentes(async (_req, ctx: Ctx) => {
  const r = await comHistorico(Number((await ctx.params).id));
  return r ?? NextResponse.json({ erro: "não encontrada" }, { status: 404 });
});

export const PATCH = rotaAgentes(async (req, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  await etapaPeloAgente(id, await req.json());
  return comHistorico(id);
});

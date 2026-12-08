// POST /api/agentes/tarefas/:id/pr: { situacao: "mergeado" | "fechado", base: "hmg" | "dev", link?, testar? }
// testar: true (orquestrador com teste automático) leva o merge na hmg para "Teste automático na homologação".
// O orquestrador avisa que o PR da tarefa entrou (ou foi fechado); o painel anda a etapa sozinho.
import { situacaoDoPr } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = rotaAgentes(async (req, ctx: Ctx) => {
  await situacaoDoPr(Number((await ctx.params).id), await req.json());
  return { ok: true };
});

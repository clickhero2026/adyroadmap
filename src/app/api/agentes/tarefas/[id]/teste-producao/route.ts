// PATCH /api/agentes/tarefas/:id/teste-producao: { resultado: "testando" } ao começar;
// { resultado: "passou" | "falhou" | "nao_testou", texto, autor? } no fim (o relatório vai para o histórico).
// Os prints vão antes, como registro com arquivos (POST /api/agentes/tarefas/:id/eventos).
import { resultadoTesteProducao } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = rotaAgentes(async (req, ctx: Ctx) => {
  await resultadoTesteProducao(Number((await ctx.params).id), await req.json());
  return { ok: true };
});

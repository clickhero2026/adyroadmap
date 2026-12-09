// POST /api/agentes/decisoes/:id
//   {"acao": "iniciar"} → 200 {ok: true} se o orquestrador pegou; {ok: false} se outro já pegou.
//   {"parecer": "...md", "recomendacao": "...", "custo_usd": 0.06} ou {"erro": "..."} → conclui.
import { concluirDecisao, iniciarDecisao } from "@/lib/decisoes";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const POST = rotaAgentes(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const id = Number((await ctx.params).id);
  const corpo = (await req.json()) as Record<string, unknown>;
  if (corpo.acao === "iniciar") return { ok: await iniciarDecisao(id) };
  return concluirDecisao(id, corpo);
});

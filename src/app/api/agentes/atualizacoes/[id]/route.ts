// PATCH /api/agentes/atualizacoes/:id: o orquestrador devolve o resultado do que fez com o pacote.
// { status: "montando" } ao começar; { status: "pronta", link, resumo, tecnico, fora: [{ id, motivo }] } com o PR montado;
// { status: "travada", erro } quando parou; { status: "publicada" } depois do merge;
// { status: "desfeita", link } ou { status: "falhou_desfazer", erro } depois de desfazer.
import { resultadoDaAtualizacao } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = rotaAgentes(async (req, ctx: Ctx) => {
  await resultadoDaAtualizacao(Number((await ctx.params).id), await req.json());
  return { ok: true };
});

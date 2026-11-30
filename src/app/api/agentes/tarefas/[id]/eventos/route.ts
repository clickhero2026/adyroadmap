// POST /api/agentes/tarefas/:id/eventos: { autor, texto } registra algo no histórico (spec, resumo do PR, dúvida).
import { registrarEvento } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = rotaAgentes(async (req, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  const d = (await req.json()) as { autor?: unknown; texto?: unknown };
  await registrarEvento(id, d.autor, "registro", d.texto);
  return { ok: true };
});

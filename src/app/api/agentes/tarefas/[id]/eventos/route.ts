// POST /api/agentes/tarefas/:id/eventos: { autor, texto, tecnico? } registra algo no histórico.
// tecnico: true guarda detalhes para os agentes (a tela mostra fechado).
import { registrarEvento } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = rotaAgentes(async (req, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  const d = (await req.json()) as { autor?: unknown; texto?: unknown; tecnico?: unknown };
  await registrarEvento(id, d.autor, d.tecnico === true ? "tecnico" : "registro", d.texto);
  return { ok: true };
});

// POST /api/agentes/tarefas/:id/subtarefas: { subtarefas: [{ titulo, descricao, peso?, depende_da_anterior? }], autor? }
// O orquestrador cria as outras partes de uma tarefa que o agente dividiu (só com a spec da principal aprovada).
import { criarSubtarefas } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = rotaAgentes(async (req, ctx: Ctx) => ({
  subtarefas: await criarSubtarefas(Number((await ctx.params).id), await req.json()),
}));

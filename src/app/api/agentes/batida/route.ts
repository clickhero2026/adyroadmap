// POST /api/agentes/batida: sinal de vida do orquestrador.
// Corpo: { agentes: [{ nome, tarefa_id, acao }], erro: "texto" | null }. Responde { pausado }.
import { registrarBatida } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const POST = rotaAgentes(async (req) => registrarBatida(await req.json()));

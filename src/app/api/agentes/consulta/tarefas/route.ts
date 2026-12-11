// GET /api/agentes/consulta/tarefas: lista das tarefas para os agentes consultarem sozinhos (só leitura).
// ?situacao=todas|abertas|concluidas|agentes|producao &busca=texto &objetivo=id &ids=1,2,3 &limite=200
// Aceita o token de consulta (derivado do AGENTES_API_TOKEN, entregue ao Claude Code pelo orquestrador).
import { consultarTarefas } from "@/lib/dados";
import { rotaConsulta } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaConsulta(async (req) => {
  const p = new URL(req.url).searchParams;
  return consultarTarefas({ busca: p.get("busca"), situacao: p.get("situacao"), objetivo: p.get("objetivo"), ids: p.get("ids"), limite: p.get("limite") });
});

// GET /api/agentes/acompanhar: tarefas cujo PR espera o merge do Rafael (hmg ou produção).
// O orquestrador confere cada PR no GitHub e avisa o resultado em POST /api/agentes/tarefas/:id/pr.
import { prsParaAcompanhar } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaAgentes(async () => ({ tarefas: await prsParaAcompanhar() }));

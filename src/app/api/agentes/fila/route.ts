// GET /api/agentes/fila: tarefas que esperam os agentes, com o histórico de cada uma.
import { filaDosAgentes } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaAgentes(async () => filaDosAgentes());

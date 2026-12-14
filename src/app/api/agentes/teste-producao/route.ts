// GET /api/agentes/teste-producao: a próxima tarefa para o agente testador conferir no app de produção
// (já publicada há alguns minutos), com histórico e anexos. { tarefa: null } quando não há nenhuma ou o time está pausado.
import { proximoTesteProducao } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaAgentes(async () => ({ tarefa: await proximoTesteProducao() }));

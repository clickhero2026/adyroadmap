// GET /api/agentes/atualizacao: o que o orquestrador faz agora com a atualização em lote.
// { acao: null } | { acao: "montar", atualizacao, tarefas (com histórico) } | { acao: "publicar" | "desfazer", atualizacao, tarefas }.
// No dia e na hora de montar, esta chamada também junta no pacote as tarefas aprovadas que estão esperando.
import { acaoDaAtualizacao } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaAgentes(async () => acaoDaAtualizacao());

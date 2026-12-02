-- Passo final do time de agentes: da homologação para a produção.
-- em_homologacao: o PR entrou na hmg e o Rafael testa; para_producao: um agente monta o PR para a dev
-- só com a mudança da tarefa; pronto_producao: o Rafael faz o merge desse PR. Lista igual a ETAPAS_AGENTE (src/lib/rotulos.ts).
ALTER TABLE "tarefas" DROP CONSTRAINT "tarefas_etapa_agente_valida";--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_etapa_agente_valida" CHECK ("etapa_agente" IN ('na_fila', 'spec', 'aguardando_ok', 'aprovada', 'codando', 'em_revisao', 'ajuste', 'pronto_validar', 'em_homologacao', 'para_producao', 'pronto_producao', 'bloqueado'));

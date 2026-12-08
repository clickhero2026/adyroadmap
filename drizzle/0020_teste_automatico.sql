-- 08/12 (Rafael): depois do merge na hmg, um agente testador roda o roteiro da tarefa na homologação,
-- tira prints e escreve o relatório na tarefa. Nova etapa testando_hmg (vez dos agentes) entre
-- pronto_validar e em_homologacao. Passou ou não deu para testar: em_homologacao (Rafael confere e aprova).
-- Falhou: ajuste (os agentes corrigem e abrem outro PR).
ALTER TABLE "tarefas" DROP CONSTRAINT "tarefas_etapa_agente_valida";--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_etapa_agente_valida" CHECK ("etapa_agente" IN ('na_fila', 'spec', 'aguardando_ok', 'aprovada', 'codando', 'em_revisao', 'ajuste', 'pronto_validar', 'testando_hmg', 'em_homologacao', 'na_atualizacao', 'para_producao', 'pronto_producao', 'conferir_producao', 'bloqueado'));

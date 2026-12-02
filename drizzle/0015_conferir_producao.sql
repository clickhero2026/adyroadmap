-- Depois do merge na dev, a tarefa espera o Rafael conferir no app de produção (conferir_producao)
-- e só então fica Concluída. Lista igual a ETAPAS_AGENTE (src/lib/rotulos.ts).
ALTER TABLE "tarefas" DROP CONSTRAINT "tarefas_etapa_agente_valida";--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_etapa_agente_valida" CHECK ("etapa_agente" IN ('na_fila', 'spec', 'aguardando_ok', 'aprovada', 'codando', 'em_revisao', 'ajuste', 'pronto_validar', 'em_homologacao', 'para_producao', 'pronto_producao', 'conferir_producao', 'bloqueado'));

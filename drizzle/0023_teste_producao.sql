-- Teste automático em produção (14/12, Rafael): depois que a mudança sobe (pacote ou urgente), a tarefa fica em
-- conferir_producao e um agente testador roda o roteiro dela no app de produção, só olhando e navegando, com uma
-- conta de teste própria. O resultado vai para o histórico da tarefa; falha gera aviso no WhatsApp.
-- As tarefas que já estavam esperando conferência antes desta migration não são testadas (pulado).
ALTER TABLE "tarefas" ADD COLUMN "teste_producao" text;--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "teste_producao_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "teste_producao_aviso" text;--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_teste_producao_valido" CHECK ("teste_producao" IN ('esperando', 'testando', 'passou', 'falhou', 'nao_testou', 'pulado'));--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_teste_producao_aviso_valido" CHECK ("teste_producao_aviso" IN ('pendente', 'enviado', 'falhou'));--> statement-breakpoint
UPDATE "tarefas" SET "teste_producao" = 'pulado', "teste_producao_em" = now() WHERE "etapa_agente" = 'conferir_producao';

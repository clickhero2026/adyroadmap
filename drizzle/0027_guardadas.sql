-- 15/12 (Rafael): etapa "guardada" = já na homologação, mas só vai para produção quando todo o objetivo (grupo) estiver pronto.
-- Fica fora da vez do Rafael e de qualquer atualização, num bloco separado da tela Time.
ALTER TABLE "tarefas" DROP CONSTRAINT "tarefas_etapa_agente_valida";--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_etapa_agente_valida" CHECK ("etapa_agente" IN ('na_fila', 'spec', 'aguardando_ok', 'aprovada', 'codando', 'em_revisao', 'ajuste', 'pronto_validar', 'testando_hmg', 'em_homologacao', 'na_atualizacao', 'guardada', 'para_producao', 'pronto_producao', 'conferir_producao', 'bloqueado'));--> statement-breakpoint
-- As 38 tarefas que ficaram fora do pacote de 15/12 por dependerem de objetivos ainda incompletos (idiomas, onboarding novo,
-- app novo e carrossel, Google, Asaas, 3 marcas, correções que dependem deles). Rafael pediu para guardá-las (15/12, 15h47).
WITH movidas AS (
  UPDATE "tarefas" SET "etapa_agente" = 'guardada', "agente" = NULL, "fora_motivo" = NULL, "fora_em" = NULL
  WHERE "id" IN (23, 56, 59, 63, 69, 77, 78, 79, 80, 82, 83, 84, 85, 86, 87, 88, 90, 91, 92, 98, 100, 106, 107, 112, 113, 114,
                 115, 116, 118, 119, 120, 121, 122, 123, 124, 127, 128, 129)
    AND "etapa_agente" IN ('em_homologacao', 'na_atualizacao') AND "atualizacao_id" IS NULL
  RETURNING "id"
)
INSERT INTO "tarefa_eventos" ("tarefa_id", "autor", "tipo", "texto")
SELECT "id", 'orquestrador', 'registro',
  'Guardada até o grupo ficar pronto (pedido do Rafael em 15/12). Não entra em nenhuma atualização. Quando todas as tarefas do objetivo estiverem na homologação, use **Voltar para testar** ou **Aprovado**.'
FROM movidas;

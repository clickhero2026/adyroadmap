-- 15/12 (Rafael): o quadro de tarefas precisa mostrar em "Fazendo" o que os agentes estão fazendo, igual à tela Time.
-- 1) Teste automático na homologação é trabalho dos agentes: passa a contar como Fazendo (antes era Em validação).
UPDATE "tarefas" SET "status" = 'fazendo', "iniciada_em" = COALESCE("iniciada_em", hoje())
WHERE "etapa_agente" = 'testando_hmg' AND "status" = 'em_validacao';--> statement-breakpoint
-- 2) Partes criadas pelos agentes nasciam em A fazer e nunca mudavam enquanto esperavam um agente.
--    Com spec aprovada e sem esperar outra parte entrar na homologação, contam como Fazendo (como as demais).
--    As que ainda esperam ficam em A fazer e aparecem em "Na fila" na tela Time.
UPDATE "tarefas" tt SET "status" = 'fazendo', "iniciada_em" = COALESCE(tt."iniciada_em", hoje())
WHERE tt."etapa_agente" IN ('aprovada', 'codando', 'em_revisao', 'ajuste') AND tt."status" = 'a_fazer'
  AND NOT EXISTS (
    SELECT 1 FROM "tarefas" w WHERE w."id" = tt."espera_tarefa_id"
      AND w."status" NOT IN ('concluida', 'cancelada')
      AND w."etapa_agente" IN ('na_fila', 'spec', 'aguardando_ok', 'aprovada', 'codando', 'em_revisao', 'ajuste', 'pronto_validar', 'bloqueado'));

-- 14/12 (Rafael): a tarefa conta como "Fazendo" desde que o agente começa a escrever a spec, não só depois da aprovação.
-- O código passou a mudar o status em spec e aguardando_ok; aqui acertamos as tarefas que já estão nessas etapas.
UPDATE "tarefas" SET "status" = 'fazendo', "iniciada_em" = COALESCE("iniciada_em", hoje())
WHERE "etapa_agente" IN ('spec', 'aguardando_ok') AND "status" = 'a_fazer';

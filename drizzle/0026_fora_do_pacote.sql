ALTER TABLE "tarefas" ADD COLUMN "fora_motivo" text;--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "fora_em" timestamp with time zone;--> statement-breakpoint
-- 15/12 (Rafael): tarefa que ficou fora do pacote não volta mais para "Testar na homologação"; continua aprovada,
-- esperando o próximo pacote. Aqui devolvemos à Próxima atualização as que voltaram para a homologação só por isso:
-- a última decisão do Rafael foi aprovar (evento 'producao'), e depois disso só veio o "ficou fora" do orquestrador.
WITH fora AS (
  SELECT DISTINCT ON (e.tarefa_id) e.tarefa_id, e.id, e.criado_em, split_part(e.texto, E'\n\n', 2) AS motivo
  FROM tarefa_eventos e
  WHERE e.tipo = 'registro' AND e.texto LIKE 'Esta tarefa ficou fora da atualização.%'
  ORDER BY e.tarefa_id, e.id DESC
), voltar AS (
  SELECT f.* FROM fora f JOIN tarefas tt ON tt.id = f.tarefa_id
  WHERE tt.etapa_agente = 'em_homologacao' AND tt.atualizacao_id IS NULL
    -- Depois do "ficou fora" nada mudou (nem reenvio, ajuste, retirada, nova aprovação ou nova entrada na hmg).
    AND NOT EXISTS (SELECT 1 FROM tarefa_eventos x WHERE x.tarefa_id = f.tarefa_id AND x.id > f.id
                      AND (x.tipo IN ('producao', 'ajuste', 'envio', 'retirada', 'aprovacao')
                           OR x.texto LIKE 'A mudança entrou na homologação%' OR x.texto LIKE 'Tirada da próxima atualização%'))
    -- Antes dele, a última decisão do Rafael foi aprovar para produção.
    AND (SELECT x.tipo FROM tarefa_eventos x WHERE x.tarefa_id = f.tarefa_id AND x.id < f.id
           AND (x.tipo IN ('producao', 'ajuste', 'envio', 'retirada') OR x.texto LIKE 'Tirada da próxima atualização%')
         ORDER BY x.id DESC LIMIT 1) = 'producao'
), movidas AS (
  UPDATE tarefas tt SET etapa_agente = 'na_atualizacao', fora_motivo = NULLIF(v.motivo, ''), fora_em = v.criado_em
  FROM voltar v WHERE tt.id = v.tarefa_id
  RETURNING tt.id
)
INSERT INTO tarefa_eventos (tarefa_id, autor, tipo, texto)
SELECT id, 'orquestrador', 'registro',
  'Voltou para **Próxima atualização**: sua aprovação continua valendo. Ela tinha voltado para a homologação só porque ficou fora do último pacote. Agora tenta de novo sozinha no próximo pacote; você não precisa aprovar de novo.'
FROM movidas;

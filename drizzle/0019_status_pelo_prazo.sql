-- Regras de 08/12 (Rafael): o status do objetivo diz só se ele vai cumprir o prazo.
-- Atrasado: o prazo do objetivo passou. Em risco: 10 pontos ou mais abaixo do ritmo do calendário.
-- Tarefa atrasada ou bloqueada não muda mais o status; vira aviso na tela Diretores.
-- Calendário: do início previsto até o prazo; sem início previsto, do dia em que o trabalho começou.
-- Novas colunas no fim: falta_planejar (sem prazo ou sem tarefas) e tarefas_depois_do_prazo
-- (tarefas abertas com prazo depois do prazo do objetivo).
CREATE OR REPLACE VIEW v_objetivos AS
WITH agg AS (
  SELECT
    o.id AS objetivo_id,
    COALESCE(SUM(t.peso) FILTER (WHERE t.status <> 'cancelada'), 0)::integer AS peso_total,
    COALESCE(SUM(t.peso) FILTER (WHERE t.status = 'concluida'), 0)::integer AS peso_concluido,
    COUNT(t.id) FILTER (WHERE t.status <> 'cancelada')::integer AS tarefas_total,
    COUNT(t.id) FILTER (WHERE t.status = 'concluida')::integer AS tarefas_concluidas,
    COUNT(t.id) FILTER (WHERE t.situacao = 'atrasada')::integer AS tarefas_atrasadas,
    COUNT(t.id) FILTER (WHERE t.status = 'bloqueada')::integer AS tarefas_bloqueadas,
    COUNT(t.id) FILTER (WHERE t.status NOT IN ('a_fazer', 'cancelada'))::integer AS tarefas_iniciadas,
    COUNT(t.id) FILTER (WHERE t.status NOT IN ('concluida', 'cancelada'))::integer AS tarefas_abertas,
    MIN(COALESCE(t.iniciada_em, t.concluida_em)) AS primeira_iniciada,
    MAX(t.concluida_em) FILTER (WHERE t.status = 'concluida') AS ultima_concluida
  FROM objetivos o
  LEFT JOIN v_tarefas t ON t.objetivo_id = o.id
  GROUP BY o.id
),
base AS (
  SELECT
    -- Colunas explícitas: a view mantém as mesmas colunas de antes (beneficios fica fora dela).
    o.id, o.area_id, o.nome, o.tipo, o.prioridade, o.responsavel, o.inicio_previsto, o.prazo, o.iniciado_em,
    -- Entrega automática: com tarefas, entregue quando nenhuma está aberta, na data da última concluída.
    CASE
      WHEN agg.tarefas_total = 0 THEN o.entregue_em
      WHEN agg.tarefas_abertas = 0 THEN COALESCE(agg.ultima_concluida, (o.criado_em AT TIME ZONE 'America/Sao_Paulo')::date)
    END AS entregue_em,
    o.descricao_publica, o.publico, o.marcacao, o.nota_interna, o.criado_em,
    a.nome AS area_nome,
    a.ordem AS area_ordem,
    agg.peso_total,
    agg.peso_concluido,
    agg.tarefas_total,
    agg.tarefas_concluidas,
    agg.tarefas_atrasadas,
    agg.tarefas_bloqueadas,
    agg.tarefas_iniciadas,
    agg.tarefas_abertas,
    COALESCE(o.iniciado_em, agg.primeira_iniciada) AS inicio_efetivo,
    CASE
      -- Item entregue sem tarefas registradas (legado do roadmap) conta como 100%.
      WHEN agg.tarefas_total = 0 AND o.entregue_em IS NOT NULL THEN 100
      WHEN agg.peso_total > 0 THEN floor(100.0 * agg.peso_concluido / agg.peso_total)::integer
      ELSE 0
    END AS pct,
    CASE
      WHEN o.prazo IS NOT NULL AND o.prazo > COALESCE(o.inicio_previsto, o.iniciado_em, agg.primeira_iniciada)
        THEN LEAST(100, GREATEST(0,
          round(100.0 * (hoje() - COALESCE(o.inicio_previsto, o.iniciado_em, agg.primeira_iniciada))
            / (o.prazo - COALESCE(o.inicio_previsto, o.iniciado_em, agg.primeira_iniciada)))
        ))::integer
    END AS pct_esperado
  FROM objetivos o
  JOIN areas a ON a.id = o.area_id
  JOIN agg ON agg.objetivo_id = o.id
),
com_status AS (
  SELECT
    b.*,
    CASE
      WHEN b.marcacao = 'cancelado' THEN 'cancelado'
      WHEN b.entregue_em IS NOT NULL AND b.tarefas_abertas = 0 THEN 'entregue'
      WHEN b.marcacao = 'adiado' THEN 'adiado'
      -- Atrasado: o prazo do objetivo passou.
      WHEN b.prazo IS NOT NULL AND b.prazo < hoje() THEN 'atrasado'
      -- Em risco: 10 pontos ou mais abaixo do ritmo do calendário.
      WHEN (b.pct_esperado - b.pct) >= 10 THEN 'em_risco'
      ELSE 'em_dia'
    END AS status
  FROM base b
)
SELECT
  s.*,
  CASE
    WHEN s.status = 'entregue' THEN 'entregue'
    WHEN s.iniciado_em IS NOT NULL OR s.tarefas_iniciadas > 0 THEN 'em_andamento'
    ELSE 'previsto'
  END AS fase,
  (
    SELECT count(*)::integer FROM tarefas t
    WHERE t.objetivo_id = s.id
      AND t.status <> 'cancelada'
      AND s.inicio_efetivo IS NOT NULL
      AND (t.criada_em AT TIME ZONE 'America/Sao_Paulo')::date > s.inicio_efetivo
  ) AS tarefas_novas,
  (s.prazo IS NULL OR s.tarefas_total = 0) AS falta_planejar,
  (
    SELECT count(*)::integer FROM tarefas t
    WHERE t.objetivo_id = s.id
      AND t.status NOT IN ('concluida', 'cancelada')
      AND s.prazo IS NOT NULL
      AND t.prazo > s.prazo
  ) AS tarefas_depois_do_prazo
FROM com_status s;
--> statement-breakpoint

-- Saúde geral (tela Diretores e resumo do WhatsApp), nas regras de 08/12.
-- Em acompanhamento: não entregues/cancelados/adiados e que já começaram ou têm prazo.
-- "Falta planejar" (sem prazo ou sem tarefas) fica fora de em dia / em risco; atrasado conta sempre.
-- Cor: vermelho se um P1 passou do prazo ou 1 em cada 5 objetivos medidos passou do prazo;
--      amarelo se algum está atrasado ou em risco; verde se todos estão em dia.
DROP VIEW v_saude;
--> statement-breakpoint
CREATE VIEW v_saude AS
WITH ativos AS (
  SELECT * FROM v_objetivos
  WHERE status IN ('atrasado', 'em_risco', 'em_dia')
    AND (fase = 'em_andamento' OR prazo IS NOT NULL)
),
c AS (
  SELECT
    count(*)::integer AS objetivos,
    count(*) FILTER (WHERE status = 'em_dia' AND NOT falta_planejar)::integer AS em_dia,
    count(*) FILTER (WHERE status = 'em_risco' AND NOT falta_planejar)::integer AS em_risco,
    count(*) FILTER (WHERE status = 'atrasado')::integer AS atrasados,
    count(*) FILTER (WHERE status = 'atrasado' AND prioridade = 'P1')::integer AS atrasados_p1,
    count(*) FILTER (WHERE status <> 'atrasado' AND falta_planejar)::integer AS a_planejar,
    COALESCE(sum(tarefas_total), 0)::integer AS tarefas,
    COALESCE(sum(tarefas_concluidas), 0)::integer AS tarefas_concluidas,
    COALESCE(sum(tarefas_atrasadas), 0)::integer AS tarefas_atrasadas,
    COALESCE(sum(tarefas_bloqueadas), 0)::integer AS tarefas_bloqueadas,
    COALESCE(sum(peso_total), 0)::integer AS peso_total,
    COALESCE(sum(peso_concluido), 0)::integer AS peso_concluido
  FROM ativos
)
SELECT
  c.*,
  (c.em_dia + c.em_risco + c.atrasados) AS medidos,
  CASE WHEN c.peso_total > 0 THEN floor(100.0 * c.peso_concluido / c.peso_total)::integer ELSE 0 END AS pct,
  CASE
    WHEN c.atrasados_p1 > 0 OR (c.atrasados > 0 AND c.atrasados * 5 >= c.em_dia + c.em_risco + c.atrasados) THEN 'vermelho'
    WHEN c.atrasados > 0 OR c.em_risco > 0 THEN 'amarelo'
    ELSE 'verde'
  END AS cor
FROM c;

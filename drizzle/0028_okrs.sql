CREATE TABLE "okr_acoes" (
	"id" serial PRIMARY KEY NOT NULL,
	"plano_id" integer NOT NULL,
	"area_id" integer,
	"resultado_id" integer,
	"texto" text NOT NULL,
	"quem" text[] DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'nao_comecou' NOT NULL,
	"prioridade" smallint,
	"mes" text,
	"frequencia" text,
	"porque" text,
	"como" text,
	"quanto" text,
	"arquivado" boolean DEFAULT false NOT NULL,
	"atualizado_em" timestamp with time zone,
	"atualizado_por" text
);
--> statement-breakpoint
CREATE TABLE "okr_areas" (
	"id" serial PRIMARY KEY NOT NULL,
	"plano_id" integer NOT NULL,
	"nome" text NOT NULL,
	"responsavel" text,
	"ordem" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "okr_historico" (
	"id" serial PRIMARY KEY NOT NULL,
	"plano_id" integer NOT NULL,
	"em" timestamp with time zone DEFAULT now() NOT NULL,
	"autor" text NOT NULL,
	"acao" text NOT NULL,
	"tipo" text NOT NULL,
	"registro_id" integer,
	"nome" text NOT NULL,
	"mudancas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"antes" jsonb,
	"desfeito" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "okr_mrr" (
	"id" serial PRIMARY KEY NOT NULL,
	"plano_id" integer NOT NULL,
	"mes" text NOT NULL,
	"valor" double precision NOT NULL,
	"clientes" integer,
	"arquivado" boolean DEFAULT false NOT NULL,
	"atualizado_em" timestamp with time zone,
	"atualizado_por" text
);
--> statement-breakpoint
CREATE TABLE "okr_objetivos" (
	"id" serial PRIMARY KEY NOT NULL,
	"area_id" integer NOT NULL,
	"texto" text NOT NULL,
	"prazo" date,
	"ordem" integer DEFAULT 0 NOT NULL,
	"arquivado" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "okr_planos" (
	"id" serial PRIMARY KEY NOT NULL,
	"ano" integer NOT NULL,
	"nome" text NOT NULL,
	"pessoas" text[] DEFAULT '{}' NOT NULL,
	"meta_valor" double precision NOT NULL,
	"meta_prazo" date NOT NULL,
	"meta_clientes" integer,
	"meta_ticket" double precision,
	"pessimista" double precision NOT NULL,
	"realista" double precision NOT NULL,
	"otimista" double precision NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "okr_planos_ano_unique" UNIQUE("ano")
);
--> statement-breakpoint
CREATE TABLE "okr_resultados" (
	"id" serial PRIMARY KEY NOT NULL,
	"objetivo_id" integer NOT NULL,
	"texto" text NOT NULL,
	"pct" smallint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'nao_comecou' NOT NULL,
	"proximo" text,
	"prazo" date,
	"responsavel" text,
	"lembrete" boolean DEFAULT false NOT NULL,
	"ordem" integer DEFAULT 0 NOT NULL,
	"arquivado" boolean DEFAULT false NOT NULL,
	"atualizado_em" timestamp with time zone,
	"atualizado_por" text
);
--> statement-breakpoint
CREATE TABLE "okr_textos" (
	"id" serial PRIMARY KEY NOT NULL,
	"plano_id" integer NOT NULL,
	"chave" text NOT NULL,
	"texto" text DEFAULT '' NOT NULL,
	"atualizado_em" timestamp with time zone,
	"atualizado_por" text
);
--> statement-breakpoint
ALTER TABLE "okr_acoes" ADD CONSTRAINT "okr_acoes_plano_id_okr_planos_id_fk" FOREIGN KEY ("plano_id") REFERENCES "public"."okr_planos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_acoes" ADD CONSTRAINT "okr_acoes_area_id_okr_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."okr_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_acoes" ADD CONSTRAINT "okr_acoes_resultado_id_okr_resultados_id_fk" FOREIGN KEY ("resultado_id") REFERENCES "public"."okr_resultados"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_areas" ADD CONSTRAINT "okr_areas_plano_id_okr_planos_id_fk" FOREIGN KEY ("plano_id") REFERENCES "public"."okr_planos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_historico" ADD CONSTRAINT "okr_historico_plano_id_okr_planos_id_fk" FOREIGN KEY ("plano_id") REFERENCES "public"."okr_planos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_mrr" ADD CONSTRAINT "okr_mrr_plano_id_okr_planos_id_fk" FOREIGN KEY ("plano_id") REFERENCES "public"."okr_planos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_objetivos" ADD CONSTRAINT "okr_objetivos_area_id_okr_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."okr_areas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_resultados" ADD CONSTRAINT "okr_resultados_objetivo_id_okr_objetivos_id_fk" FOREIGN KEY ("objetivo_id") REFERENCES "public"."okr_objetivos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "okr_textos" ADD CONSTRAINT "okr_textos_plano_id_okr_planos_id_fk" FOREIGN KEY ("plano_id") REFERENCES "public"."okr_planos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "okr_historico_plano_idx" ON "okr_historico" USING btree ("plano_id","em");--> statement-breakpoint
CREATE UNIQUE INDEX "okr_mrr_mes_idx" ON "okr_mrr" USING btree ("plano_id","mes");--> statement-breakpoint
CREATE UNIQUE INDEX "okr_textos_chave_idx" ON "okr_textos" USING btree ("plano_id","chave");--> statement-breakpoint
ALTER TABLE "okr_resultados" ADD CONSTRAINT "okr_resultados_pct_valido" CHECK ("pct" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "okr_resultados" ADD CONSTRAINT "okr_resultados_status_valido" CHECK ("status" IN ('nao_comecou', 'em_andamento', 'em_risco', 'concluido'));--> statement-breakpoint
ALTER TABLE "okr_acoes" ADD CONSTRAINT "okr_acoes_status_valido" CHECK ("status" IN ('nao_comecou', 'em_andamento', 'em_risco', 'concluido'));--> statement-breakpoint
-- Resultados que valem na conta: não retirados e que já dão para medir (lembrete fica de fora).
-- O andamento do objetivo, da área e do plano é a média dos resultados-chave que há neles; vazio é NULL, nunca 0%.
CREATE VIEW v_okr_resultados AS
SELECT
  r.*,
  o.area_id,
  a.plano_id,
  (r.prazo IS NOT NULL AND r.prazo < hoje() AND r.status <> 'concluido') AS atrasado
FROM okr_resultados r
JOIN okr_objetivos o ON o.id = r.objetivo_id
JOIN okr_areas a ON a.id = o.area_id
WHERE NOT r.arquivado AND NOT o.arquivado;
--> statement-breakpoint
CREATE VIEW v_okr_objetivos AS
SELECT
  o.*,
  a.plano_id,
  round(avg(r.pct) FILTER (WHERE NOT r.lembrete))::integer AS andamento,
  (count(r.id) FILTER (WHERE NOT r.lembrete))::integer AS medidos
FROM okr_objetivos o
JOIN okr_areas a ON a.id = o.area_id
LEFT JOIN v_okr_resultados r ON r.objetivo_id = o.id
WHERE NOT o.arquivado
GROUP BY o.id, a.plano_id;
--> statement-breakpoint
CREATE VIEW v_okr_areas AS
SELECT
  a.*,
  round(avg(r.pct) FILTER (WHERE NOT r.lembrete))::integer AS andamento,
  (count(r.id) FILTER (WHERE NOT r.lembrete))::integer AS medidos,
  (count(r.id) FILTER (WHERE NOT r.lembrete AND r.prazo IS NULL))::integer AS sem_prazo,
  (count(r.id) FILTER (WHERE NOT r.lembrete AND r.status <> 'concluido' AND COALESCE(r.proximo, '') = ''))::integer AS sem_proximo
FROM okr_areas a
LEFT JOIN v_okr_resultados r ON r.area_id = a.id
GROUP BY a.id;
--> statement-breakpoint
CREATE VIEW v_okr_planos AS
SELECT p.*, round(avg(r.pct) FILTER (WHERE NOT r.lembrete))::integer AS andamento
FROM okr_planos p
LEFT JOIN v_okr_resultados r ON r.plano_id = p.id
GROUP BY p.id;

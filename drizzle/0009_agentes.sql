CREATE TABLE "agentes" (
	"nome" text PRIMARY KEY NOT NULL,
	"tarefa_id" integer,
	"acao" text,
	"atualizado_em" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "agentes_estado" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"pausado" boolean DEFAULT false NOT NULL,
	"ultimo_contato" timestamp with time zone,
	"erro" text
);
--> statement-breakpoint
CREATE TABLE "tarefa_eventos" (
	"id" serial PRIMARY KEY NOT NULL,
	"tarefa_id" integer NOT NULL,
	"autor" text NOT NULL,
	"tipo" text NOT NULL,
	"texto" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "descricao" text;--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "etapa_agente" text;--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "agente" text;--> statement-breakpoint
ALTER TABLE "agentes" ADD CONSTRAINT "agentes_tarefa_id_tarefas_id_fk" FOREIGN KEY ("tarefa_id") REFERENCES "public"."tarefas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tarefa_eventos" ADD CONSTRAINT "tarefa_eventos_tarefa_id_tarefas_id_fk" FOREIGN KEY ("tarefa_id") REFERENCES "public"."tarefas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Etapas válidas do time de agentes (mesma lista de ETAPAS_AGENTE em src/lib/rotulos.ts).
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_etapa_agente_valida" CHECK ("etapa_agente" IN ('na_fila', 'spec', 'aguardando_ok', 'aprovada', 'codando', 'em_revisao', 'ajuste', 'pronto_validar', 'bloqueado'));--> statement-breakpoint
CREATE INDEX "tarefa_eventos_tarefa_idx" ON "tarefa_eventos" ("tarefa_id", "criado_em");--> statement-breakpoint
INSERT INTO "agentes_estado" ("id") VALUES (1);--> statement-breakpoint
INSERT INTO "agentes" ("nome") VALUES ('orquestrador'), ('backend'), ('frontend'), ('revisor');

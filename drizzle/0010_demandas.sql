CREATE TABLE "demandas" (
	"id" serial PRIMARY KEY NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"autor" text NOT NULL,
	"pedido" text NOT NULL,
	"proposta" jsonb NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"tarefa_id" integer,
	"msg_id" text
);
--> statement-breakpoint
CREATE TABLE "whatsapp_recebidas" (
	"msg_id" text PRIMARY KEY NOT NULL,
	"recebida_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "demandas_grupo_id" text;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "demandas_grupo_nome" text;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "demandas_ativo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "demandas_numeros" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "demandas_objetivo_id" integer;--> statement-breakpoint
ALTER TABLE "demandas" ADD CONSTRAINT "demandas_tarefa_id_tarefas_id_fk" FOREIGN KEY ("tarefa_id") REFERENCES "public"."tarefas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD CONSTRAINT "whatsapp_demandas_objetivo_id_objetivos_id_fk" FOREIGN KEY ("demandas_objetivo_id") REFERENCES "public"."objetivos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demandas" ADD CONSTRAINT "demandas_status_valido" CHECK ("status" IN ('pendente', 'criada', 'cancelada'));--> statement-breakpoint
CREATE INDEX "demandas_msg_idx" ON "demandas" ("msg_id");

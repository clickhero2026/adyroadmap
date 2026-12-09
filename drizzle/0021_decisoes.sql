-- Decisões estratégicas do board (09/12, Rafael): pergunta + materiais dos sócios, pela tela Decisões ou com
-- "decidir:" no grupo dos sócios. O orquestrador roda o loop de decisão (codex-agente revisao/decidir.py) e devolve o parecer.
CREATE TABLE "decisao_anexos" (
	"id" serial PRIMARY KEY NOT NULL,
	"decisao_id" integer NOT NULL,
	"nome" text NOT NULL,
	"tipo" text NOT NULL,
	"tamanho" integer NOT NULL,
	"dados" "bytea" NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decisoes" (
	"id" serial PRIMARY KEY NOT NULL,
	"pergunta" text NOT NULL,
	"contexto" text DEFAULT '' NOT NULL,
	"pesquisar" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'na_fila' NOT NULL,
	"origem" text DEFAULT 'painel' NOT NULL,
	"pedida_por" text NOT NULL,
	"grupo_id" text,
	"msg_id" text,
	"parecer" text,
	"recomendacao" text,
	"custo_usd" text,
	"erro" text,
	"aviso_whatsapp" text,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"iniciada_em" timestamp with time zone,
	"concluida_em" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "decisao_anexos" ADD CONSTRAINT "decisao_anexos_decisao_id_decisoes_id_fk" FOREIGN KEY ("decisao_id") REFERENCES "public"."decisoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decisao_anexos_decisao_idx" ON "decisao_anexos" USING btree ("decisao_id");--> statement-breakpoint
ALTER TABLE "decisoes" ADD CONSTRAINT "decisoes_status_valido" CHECK ("status" IN ('na_fila', 'analisando', 'pronta', 'falhou'));--> statement-breakpoint
ALTER TABLE "decisoes" ADD CONSTRAINT "decisoes_origem_valida" CHECK ("origem" IN ('painel', 'whatsapp'));--> statement-breakpoint
CREATE INDEX "decisoes_status_idx" ON "decisoes" ("status");

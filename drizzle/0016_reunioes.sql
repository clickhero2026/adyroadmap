-- Anotações do Gemini da semanal dos sócios: recebidas do Google Apps Script, resumidas pela IA e mandadas no grupo.
CREATE TABLE "reunioes" (
	"id" serial PRIMARY KEY NOT NULL,
	"recebida_em" timestamp with time zone DEFAULT now() NOT NULL,
	"doc_id" text NOT NULL,
	"titulo" text NOT NULL,
	"link" text NOT NULL,
	"texto" text NOT NULL,
	"resumo" text,
	"tentativas_resumo" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'recebida' NOT NULL,
	"enviada_em" timestamp with time zone,
	"erro" text,
	CONSTRAINT "reunioes_doc_id_unique" UNIQUE("doc_id")
);
--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "reunioes_grupo_id" text;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "reunioes_grupo_nome" text;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "reunioes_ativo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp" ADD COLUMN "reunioes_filtro" text DEFAULT 'Semanal' NOT NULL;--> statement-breakpoint
ALTER TABLE "reunioes" ADD CONSTRAINT "reunioes_status_valido" CHECK ("status" IN ('recebida', 'pendente', 'enviada', 'falhou'));

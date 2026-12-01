CREATE TABLE "anexos" (
	"id" serial PRIMARY KEY NOT NULL,
	"tarefa_id" integer NOT NULL,
	"evento_id" integer,
	"nome" text NOT NULL,
	"tipo" text NOT NULL,
	"tamanho" integer NOT NULL,
	"dados" "bytea" NOT NULL,
	"autor" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "anexos" ADD CONSTRAINT "anexos_tarefa_id_tarefas_id_fk" FOREIGN KEY ("tarefa_id") REFERENCES "public"."tarefas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anexos" ADD CONSTRAINT "anexos_evento_id_tarefa_eventos_id_fk" FOREIGN KEY ("evento_id") REFERENCES "public"."tarefa_eventos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "anexos_tarefa_idx" ON "anexos" USING btree ("tarefa_id");
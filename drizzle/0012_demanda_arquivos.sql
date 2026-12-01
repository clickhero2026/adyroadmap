CREATE TABLE "demanda_arquivos" (
	"id" serial PRIMARY KEY NOT NULL,
	"demanda_id" integer NOT NULL,
	"nome" text NOT NULL,
	"tipo" text NOT NULL,
	"dados" "bytea" NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demanda_arquivos" ADD CONSTRAINT "demanda_arquivos_demanda_id_demandas_id_fk" FOREIGN KEY ("demanda_id") REFERENCES "public"."demandas"("id") ON DELETE cascade ON UPDATE no action;
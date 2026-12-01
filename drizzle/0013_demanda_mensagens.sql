CREATE TABLE "demanda_mensagens" (
	"id" serial PRIMARY KEY NOT NULL,
	"recebida_em" timestamp with time zone DEFAULT now() NOT NULL,
	"grupo_id" text NOT NULL,
	"autor" text NOT NULL,
	"texto" text DEFAULT '' NOT NULL,
	"ouvido" text,
	"imagem_tipo" text,
	"imagem" "bytea",
	"citada_id" text,
	"msg_id" text
);

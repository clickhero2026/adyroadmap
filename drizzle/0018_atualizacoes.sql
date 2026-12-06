-- Atualização em lote (06/12, Rafael): em vez de um PR de produção por tarefa, as tarefas aprovadas na
-- homologação esperam a próxima atualização (terça e sexta, 22h). Um agente junta todas num PR só para a dev,
-- o Rafael aprova o pacote e o orquestrador faz o merge no horário, se os testes passarem.
-- montar → montando → pronta → aprovada → publicada (→ desfazer → desfeita). travada: parou e espera o Rafael.
CREATE TABLE "atualizacoes" (
  "id" serial PRIMARY KEY NOT NULL,
  "status" text DEFAULT 'montar' NOT NULL,
  "link" text,
  "link_desfazer" text,
  "resumo" text,
  "tecnico" text,
  "erro" text,
  "janela" timestamp with time zone,
  "aprovada_por" text,
  "aprovada_em" timestamp with time zone,
  "publicada_em" timestamp with time zone,
  "criada_em" timestamp with time zone DEFAULT now() NOT NULL,
  "atualizada_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "atualizacoes_status_valido" CHECK ("status" IN ('montar', 'montando', 'pronta', 'aprovada', 'publicada', 'travada', 'cancelada', 'desfazer', 'desfeita'))
);--> statement-breakpoint
-- No máximo uma atualização em aberto por vez.
CREATE UNIQUE INDEX "atualizacoes_uma_aberta" ON "atualizacoes" ((true)) WHERE "status" IN ('montar', 'montando', 'pronta', 'aprovada', 'travada');--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "atualizacao_id" integer;--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_atualizacao_id_atualizacoes_id_fk" FOREIGN KEY ("atualizacao_id") REFERENCES "public"."atualizacoes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- na_atualizacao: aprovada na homologação, esperando a próxima atualização. Lista igual a ETAPAS_AGENTE (src/lib/rotulos.ts).
ALTER TABLE "tarefas" DROP CONSTRAINT "tarefas_etapa_agente_valida";--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_etapa_agente_valida" CHECK ("etapa_agente" IN ('na_fila', 'spec', 'aguardando_ok', 'aprovada', 'codando', 'em_revisao', 'ajuste', 'pronto_validar', 'em_homologacao', 'na_atualizacao', 'para_producao', 'pronto_producao', 'conferir_producao', 'bloqueado'));

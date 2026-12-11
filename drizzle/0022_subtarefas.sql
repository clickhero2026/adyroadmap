-- Subtarefas criadas pelos agentes (11/12, Rafael): quando o agente divide uma tarefa em partes, ele mesmo cria as
-- outras partes no painel, ligadas à tarefa principal. A parte que depende da anterior espera ela entrar na homologação.
ALTER TABLE "tarefas" ADD COLUMN "tarefa_mae_id" integer;--> statement-breakpoint
ALTER TABLE "tarefas" ADD COLUMN "espera_tarefa_id" integer;--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_tarefa_mae_id_tarefas_id_fk" FOREIGN KEY ("tarefa_mae_id") REFERENCES "public"."tarefas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tarefas" ADD CONSTRAINT "tarefas_espera_tarefa_id_tarefas_id_fk" FOREIGN KEY ("espera_tarefa_id") REFERENCES "public"."tarefas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tarefas_mae_idx" ON "tarefas" ("tarefa_mae_id");

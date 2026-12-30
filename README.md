# Roadmap do ady

Gestão de tarefas ligada ao roadmap do produto. Uma base, estas telas:

| Tela | Endereço | Quem vê |
| --- | --- | --- |
| Roadmap público | `/` | Qualquer pessoa (vitrine de roadmap.useady.com.br) |
| Tarefas (dev) | `/app/tarefas` | Sócios, com login |
| Diretores | `/app/diretores` | Sócios, com login |
| Roadmap interno | `/app/roadmap` | Sócios, com login |
| OKRs | `/app/okrs` | Quem tem login (admin e diretor), que também atualiza |

Proposta e regras: https://claude.ai/artifact/SEBBAobtbvLYgoTGdgqxv4

## Modelo

`Tarefa → Objetivo → Área`. Só a tarefa é digitada no dia a dia. O % de avanço, o status
(em dia, em risco, atrasado, entregue) e a fase do roadmap (previsto, em andamento, entregue)
são calculados no banco, nas views de `drizzle/0001_regras.sql`, e todas as telas leem delas.

- **% do objetivo** = peso das tarefas concluídas ÷ peso de todas (P=1, M=2, G=3). Em validação conta 0; cancelada sai da conta.
- **Tarefa atrasada**: passou do prazo. **Em risco**: bloqueada, ou faltam 2 dias úteis ou menos e ainda está em A fazer.
- **Objetivo atrasado**: passou do prazo ou tem tarefa atrasada (o mesmo sentido do quadro de tarefas).
  **Em risco**: tem tarefa bloqueada, ou está 10 pontos ou mais abaixo do % esperado pelo ritmo
  (`(hoje − início previsto) ÷ (prazo − início previsto)`). Ficar abaixo do ritmo nunca marca atrasado.
- **Entregue**: "Entregue em" preenchido e nenhuma tarefa aberta (botão "Marcar como entregue" no objetivo).
- Marcações manuais: Adiado e Cancelado vencem o cálculo; A confirmar e A rever são só selos.
- Prazo é obrigatório para mover uma tarefa para Fazendo, Em validação ou Bloqueada.
- "Hoje" é sempre a data de São Paulo.

## Rodar localmente

```bash
npm install
cp .env.example .env   # preencha DATABASE_URL, SESSION_SECRET etc.
npm run db:migrate && npm run db:seed
npm run user:add -- voce@exemplo.com "Seu nome" "uma senha boa"
npm run dev
```

Testes das regras (precisam de um Postgres vazio, que é recriado do zero):

```bash
TEST_DATABASE_URL=postgres://.../roadmap_test npm test
```

Mudou o schema? Edite `src/db/schema.ts` e rode `npm run db:generate`. Regras e views ficam em
migrations SQL escritas à mão (`npx drizzle-kit generate --custom --name nome`).

## Deploy no Easypanel

1. No projeto da VPS, crie um serviço **Postgres** chamado `roadmap`.
2. Crie um serviço **App** apontando para este repositório (branch `main`, build por `Dockerfile`).
3. Em Environment, preencha as variáveis do `.env.example`. A `DATABASE_URL` é a URL interna do serviço `roadmap`.
4. Em Domains, adicione `roadmap.useady.com.br` (porta 3000) e aponte o DNS (registro A para o IP da VPS, ou CNAME, conforme o seu DNS).
5. Deploy. Na primeira subida o app aplica as migrations, carrega as 12 áreas e os 39 objetivos e cria o usuário de `ADMIN_EMAIL`.

Usuários: tela **Usuários** (só admin). Perfis:
- **Admin**: acesso total (tarefas, objetivos, usuários).
- **Diretor**: só consulta o roadmap interno e a visão dos diretores, sem editar. Nos OKRs e nas Decisões, também escreve.

Pelo console do serviço também funciona: `npm run user:add -- email "Nome" "senha" [admin|diretor]`.

## OKRs dos sócios

A tela `/app/okrs` acompanha o planejamento do ano: MRR contra a meta, com foco no trimestre de hoje, objetivos e
resultados-chave por área, plano de ação, base estratégica e histórico com autor. Só abre com login.

- **Primeira carga**: um admin cola o “Copiar tudo (JSON)” da página Planejamento OKR. Vale uma vez por ano de plano.
  Este repositório é público: metas e valores ficam só no banco, nunca no código, nos testes ou nos PRs.
- **Andamento**: média dos resultados-chave do objetivo, da área ou do plano (views `v_okr_*`). Lembrete e objetivo sem
  resultado ficam fora da conta.
- **Barra tracejada do gráfico**: caminho em linha reta até a meta e, depois, até o cenário realista (`src/lib/okrRotulos.ts`).
  É referência visual, não meta.
- “Retirar” não apaga do banco, e **Desfazer** volta a última mudança de um item.

## WhatsApp (resumo para os diretores, demandas e semanal dos sócios)

O container roda, junto com o site, um worker (`scripts/whatsapp.mjs`, Baileys) que:
- conecta o WhatsApp pelo QR code da tela **WhatsApp** (só admin), como um aparelho conectado;
- guarda a sessão no banco (tabela `whatsapp_auth`), então não precisa de volume no Easypanel;
- a cada 3 dias úteis, a partir da hora escolhida, manda no grupo escolhido o resumo: concluído desde o último envio, em andamento, em testes e atrasados;
- se ligado na tela, lê o **grupo de demandas** e repassa cada mensagem ao app (`POST /api/interno/demanda`). O app (`src/lib/demandas.ts`) monta a tarefa com a IA, responde no grupo com 🤖 e só cria no quadro depois de um "ok" (ou descarta com "cancelar"; outro texto ajusta). No "ok" a tarefa já vai para o time de agentes (etapa "na fila"), com o prazo que a pessoa disse ou o padrão pelo tamanho (P 2, M 5, G 10 dias úteis). Só aceita o número conectado e os números liberados na tela. Outros grupos e conversas são ignorados.
- **espera de 7 minutos**: o robô não responde a cada mensagem. Texto, áudio (já transcrito) e imagem ficam guardados em `demanda_mensagens` e o robô só reage 👀 na primeira. A cada 30 s o worker chama `POST /api/interno/demanda` com `{ "processar": true }`; 7 minutos depois da primeira mensagem (com 1 minuto sem nada novo, no máximo 12 minutos) tudo vira **uma** leitura da IA e **uma** resposta (pedido novo ou ajuste do pedido em aberto). "pronto" junta na hora; "ok" com mensagens guardadas junta e, se elas só ajustam o pedido em aberto, já cria; "cancelar" descarta só o que estava guardado. Se a IA falhar, tenta de novo até 30 minutos e então avisa.
- **áudio** é baixado pelo worker e transcrito (o robô mostra "🎤 Ouvi: ..." na resposta; "ok" falado também vale). **Imagem** (print ou foto) vai para a IA junto com a legenda e fica guardada (`demanda_arquivos`) até o "ok", quando vira anexo da tarefa (bloco Anexos). Vídeo, figurinha e documento ainda não são lidos.

Para a IA entender os pedidos: `OPENROUTER_API_KEY` (créditos do OpenRouter) e, opcional, `OPENROUTER_MODEL` (padrão `anthropic/claude-haiku-4.5`; o modelo precisa aceitar tools). Também funciona direto na Anthropic com `ANTHROPIC_API_KEY` e `ANTHROPIC_MODEL`; se as duas chaves existirem, vale o OpenRouter. Sem chave (ou se a IA não responder), o robô avisa no grupo e não guarda o pedido. A transcrição de áudio usa a mesma `OPENROUTER_API_KEY` (rota `/audio/transcriptions`, modelo `OPENROUTER_TRANSCRICAO_MODEL`, padrão `openai/whisper-1`); quem só tem a chave da Anthropic pode usar `OPENAI_API_KEY` (modelo `OPENAI_TRANSCRICAO_MODEL`, padrão `gpt-4o-mini-transcribe`), porque a API da Anthropic não transcreve áudio. O modelo de `OPENROUTER_MODEL`/`ANTHROPIC_MODEL` precisa enxergar imagem (os Claude enxergam). Quando a IA não acha o objetivo, o robô pergunta no grupo e só cria a tarefa depois que ele for definido.

- **semanal dos sócios**: um Google Apps Script na conta do Google do Rafael (o script pronto, com token, fica na tela WhatsApp) olha a cada 15 min a Agenda: quando termina um evento cujos convidados são exatamente os e-mails dos sócios (configurados na tela), procura as *Anotações do Gemini* daquele evento e manda o texto para `POST /api/reunioes` (token derivado do `SESSION_SECRET`). A cada minuto o worker chama `POST /api/interno/reuniao`: o app (`src/lib/reunioes.ts`) faz o resumo com a IA (OpenRouter) e devolve a mensagem (resumo + link do documento) para o grupo dos sócios. Sem IA, ou após 3 falhas, vai só com o link.

Variáveis opcionais: `APP_URL` (link no fim da mensagem, padrão `https://roadmap.useady.com.br`), `WA_PORT` (porta interna, padrão 3100), `WHATSAPP_DESLIGADO=1` (não sobe o worker).
O Baileys não é oficial: o WhatsApp pode bloquear o número que o usa.

## API (para o Claude e scripts)

Todas pedem `Authorization: Bearer $API_TOKEN`.

| Método | Rota | O quê |
| --- | --- | --- |
| GET | `/api/objetivos` | Áreas e objetivos com %, status e fase |
| GET | `/api/tarefas?objetivo_id=N` | Tarefas com situação |
| POST | `/api/tarefas` | Cria: `{objetivo_id, titulo, peso?, prazo?, responsavel?, status?, link?}` |
| GET/PATCH/DELETE | `/api/tarefas/:id` | Lê, altera ou exclui uma tarefa (aceita `descricao`) |

## Time de agentes

O painel é a tela do time de agentes (Claude Code na VPS). O fluxo:

1. Na tarefa, o Rafael escreve a **descrição e os critérios de aceite**, define o prazo e clica **Enviar para os agentes**.
2. O orquestrador escreve a spec no histórico e muda a etapa para **Spec para aprovar**.
3. O Rafael clica **Aprovar spec** (ou **Pedir ajuste**, com comentário). Só depois da aprovação os agentes podem programar.
4. Os agentes programam, revisam e abrem o PR para `hmg`. A etapa vira **PR pronto para validar** e o status, Em validação.
5. O Rafael faz o merge na `hmg`, testa na homologação e clica **Aprovado, vai na próxima atualização**.
6. **Atualização em lote** (terça e sexta; agenda em `AGENDA_ATUALIZACAO`, `src/lib/rotulos.ts`): ao meio-dia o painel junta as tarefas aprovadas num pacote e um agente monta um PR único para a `dev` só com os commits delas (tarefa que não cabe volta para a homologação com o motivo). O Rafael clica **Aprovar pacote** na tela Time e às 22h o orquestrador faz o merge, se os testes passarem. Assim o app reinicia duas vezes por semana, não a cada tarefa.
7. Depois da publicação, o Rafael confere no app e confirma as tarefas numa lista só, na tela Time. Se algo quebrou, **Desfazer esta atualização** abre e faz o merge do PR que volta a produção para antes dela.

**Urgente: enviar agora** (na tarefa) mantém o caminho de uma tarefa só: um agente abre o PR para a `dev` só com ela e o Rafael faz o merge.

A etapa do agente fica separada do status, e só estas etapas mexem no status: Escrevendo a spec, Spec para aprovar, Spec aprovada, Programando, Em revisão e Ajuste pedido levam para Fazendo; PR pronto para validar leva para Em validação; Precisa de você leva para Bloqueada.
A tela **Time** mostra os agentes, o que espera o Rafael e o botão de pausa. Se o orquestrador informar um erro (por exemplo, token do GitHub recusado), aparece uma faixa vermelha no topo de todas as telas.

Rotas do orquestrador, com `Authorization: Bearer $AGENTES_API_TOKEN` (o `API_TOKEN` não vale aqui, e este token não vale nas outras rotas):

| Método | Rota | O quê |
| --- | --- | --- |
| GET | `/api/agentes/fila` | `{pausado, tarefas}`: tarefas na vez dos agentes, cada uma com `eventos` (histórico). Pausado: lista vazia |
| GET | `/api/agentes/tarefas/:id` | Tarefa com histórico |
| PATCH | `/api/agentes/tarefas/:id` | `{etapa, agente?, link?, texto?, autor?}`. Etapas: `spec`, `aguardando_ok`, `codando`, `em_revisao`, `pronto_validar` (exige link do PR), `bloqueado` |
| POST | `/api/agentes/tarefas/:id/eventos` | `{autor, texto, tecnico?}`: registra no histórico. `tecnico: true` guarda detalhes para os agentes, que a tela mostra fechados (o Rafael lê só o resumo simples) |
| GET | `/api/agentes/atualizacao` | O que fazer com a atualização em lote: `{acao: null}` ou `{acao: "montar" \| "publicar" \| "desfazer", atualizacao, tarefas}`. No dia e na hora de montar, junta as tarefas aprovadas no pacote |
| PATCH | `/api/agentes/atualizacoes/:id` | Resultado: `{status: "montando"}`, `{status: "pronta", link, resumo, tecnico, fora: [{id, motivo}]}`, `{status: "travada", erro}`, `{status: "publicada"}`, `{status: "desfeita", link}` ou `{status: "falhou_desfazer", erro}` |
| GET | `/api/agentes/teste-producao` | `{tarefa}`: próxima tarefa para o agente testador conferir no app de produção (em `conferir_producao`, publicada há 15 min ou mais), com histórico e anexos; `null` sem nenhuma ou com o time pausado |
| PATCH | `/api/agentes/tarefas/:id/teste-producao` | `{resultado: "testando"}` ao começar; `{resultado: "passou" \| "falhou" \| "nao_testou", texto, autor?}` no fim. A tarefa continua esperando o Rafael confirmar; falha gera um aviso no grupo de demandas do WhatsApp |
| POST | `/api/agentes/batida` | `{agentes: [{nome, tarefa_id, acao}], erro}`: sinal de vida a cada volta. Responde `{pausado}`. `erro: null` limpa o alerta |

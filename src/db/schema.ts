import {
  type AnyPgColumn,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const tipoObjetivo = pgEnum("tipo_objetivo", [
  "funcionalidade",
  "melhoria",
  "correcao",
]);
export const prioridade = pgEnum("prioridade", ["P1", "P2", "P3"]);
export const marcacao = pgEnum("marcacao", [
  "adiado",
  "a_confirmar",
  "a_rever",
  "cancelado",
]);
export const statusTarefa = pgEnum("status_tarefa", [
  "a_fazer",
  "fazendo",
  "em_validacao",
  "bloqueada",
  "concluida",
  "cancelada",
]);

// admin: acesso total. diretor: só leitura do roadmap interno e da visão dos diretores.
export const papel = pgEnum("papel", ["admin", "diretor"]);

export const areas = pgTable("areas", {
  id: serial("id").primaryKey(),
  nome: text("nome").notNull().unique(),
  ordem: integer("ordem").notNull().default(0),
  // Chave do ícone (ver src/components/Icones.tsx). Separada do nome para sobreviver a renomeações.
  icone: text("icone"),
});

export const objetivos = pgTable("objetivos", {
  id: serial("id").primaryKey(),
  areaId: integer("area_id")
    .notNull()
    .references(() => areas.id, { onDelete: "restrict" }),
  nome: text("nome").notNull(),
  tipo: tipoObjetivo("tipo").notNull().default("funcionalidade"),
  prioridade: prioridade("prioridade").notNull().default("P2"),
  responsavel: text("responsavel"),
  inicioPrevisto: date("inicio_previsto"),
  prazo: date("prazo"),
  // Preenchido quando o trabalho começa sem tarefas registradas (itens legados do roadmap).
  iniciadoEm: date("iniciado_em"),
  entregueEm: date("entregue_em"),
  descricaoPublica: text("descricao_publica"),
  // Até 3 benefícios para o usuário, um por linha. Viram os tópicos do cartão no roadmap público.
  beneficios: text("beneficios"),
  // Novo objetivo nasce fora do roadmap público; aparecer lá é uma decisão explícita.
  publico: boolean("publico").notNull().default(false),
  marcacao: marcacao("marcacao"),
  notaInterna: text("nota_interna"),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
});

export const tarefas = pgTable("tarefas", {
  id: serial("id").primaryKey(),
  objetivoId: integer("objetivo_id")
    .notNull()
    .references(() => objetivos.id, { onDelete: "cascade" }),
  titulo: text("titulo").notNull(),
  status: statusTarefa("status").notNull().default("a_fazer"),
  peso: smallint("peso").notNull().default(2),
  responsavel: text("responsavel"),
  prazo: date("prazo"),
  iniciadaEm: date("iniciada_em"),
  concluidaEm: date("concluida_em"),
  link: text("link"),
  // O que fazer e critérios de aceite. Obrigatória para enviar a tarefa aos agentes.
  descricao: text("descricao"),
  // Etapa no time de agentes (ver ETAPAS_AGENTE em src/lib/rotulos.ts). Nulo = fora do time.
  // Separada do status para não mexer na conta de % do roadmap.
  etapaAgente: text("etapa_agente"),
  // Agente que está com a tarefa agora (ex.: backend).
  agente: text("agente"),
  // Atualização (pacote de produção) em que a tarefa entrou. Nulo = esperando a próxima ou fora dela.
  atualizacaoId: integer("atualizacao_id").references(() => atualizacoes.id, { onDelete: "set null" }),
  // Subtarefa criada pelo agente ao dividir uma tarefa (11/12): a tarefa principal ("mãe").
  tarefaMaeId: integer("tarefa_mae_id").references((): AnyPgColumn => tarefas.id, { onDelete: "set null" }),
  // Parte que depende da anterior: fica fora da fila dos agentes até essa tarefa entrar na homologação.
  esperaTarefaId: integer("espera_tarefa_id").references((): AnyPgColumn => tarefas.id, { onDelete: "set null" }),
  // Teste automático em produção (14/12): esperando | testando | passou | falhou | nao_testou | pulado.
  // Nasce "esperando" quando a tarefa entra em conferir_producao; o agente testador só olha e navega.
  testeProducao: text("teste_producao"),
  testeProducaoEm: timestamp("teste_producao_em", { withTimezone: true }),
  // Aviso de falha no WhatsApp (grupo de demandas): pendente | enviado | falhou.
  testeProducaoAviso: text("teste_producao_aviso"),
  // Ficou fora do último pacote de produção (15/12): motivo e quando. Continua aprovada (na_atualizacao) e tenta de novo.
  foraMotivo: text("fora_motivo"),
  foraEm: timestamp("fora_em", { withTimezone: true }),
  criadaEm: timestamp("criada_em", { withTimezone: true }).notNull().defaultNow(),
});

// Atualização em lote: as tarefas aprovadas na homologação sobem juntas para produção (terça e sexta, 22h).
// status: montar | montando | pronta | aprovada | publicada | travada | cancelada | desfazer | desfeita.
export const atualizacoes = pgTable("atualizacoes", {
  id: serial("id").primaryKey(),
  status: text("status").notNull().default("montar"),
  link: text("link"), // PR do pacote para a dev
  linkDesfazer: text("link_desfazer"), // PR que desfaz o pacote
  resumo: text("resumo"), // o que entra, em linguagem simples (escrito pelo agente)
  tecnico: text("tecnico"),
  erro: text("erro"), // por que parou (travada) ou por que não deu para desfazer
  janela: timestamp("janela", { withTimezone: true }), // quando o merge acontece (depois da aprovação)
  aprovadaPor: text("aprovada_por"),
  aprovadaEm: timestamp("aprovada_em", { withTimezone: true }),
  publicadaEm: timestamp("publicada_em", { withTimezone: true }),
  criadaEm: timestamp("criada_em", { withTimezone: true }).notNull().defaultNow(),
  atualizadaEm: timestamp("atualizada_em", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Time de agentes ----------

// Histórico da tarefa: comentários do Rafael e registros dos agentes.
export const tarefaEventos = pgTable("tarefa_eventos", {
  id: serial("id").primaryKey(),
  tarefaId: integer("tarefa_id")
    .notNull()
    .references(() => tarefas.id, { onDelete: "cascade" }),
  autor: text("autor").notNull(), // nome da pessoa ou do agente
  tipo: text("tipo").notNull(), // comentario | registro | envio | aprovacao | ajuste | retirada
  texto: text("texto").notNull(),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
});

// Bytes de arquivo (anexos). Guardados no banco para não depender de volume no Easypanel.
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// Anexos (PDF e imagens): da tarefa (evento_id nulo, enviados na criação ou na própria tarefa)
// ou de uma mensagem do histórico.
export const anexos = pgTable(
  "anexos",
  {
    id: serial("id").primaryKey(),
    tarefaId: integer("tarefa_id")
      .notNull()
      .references(() => tarefas.id, { onDelete: "cascade" }),
    eventoId: integer("evento_id").references(() => tarefaEventos.id, { onDelete: "cascade" }),
    nome: text("nome").notNull(),
    tipo: text("tipo").notNull(), // application/pdf | image/jpeg | image/png | ...
    tamanho: integer("tamanho").notNull(),
    dados: bytea("dados").notNull(),
    autor: text("autor").notNull(),
    criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("anexos_tarefa_idx").on(t.tarefaId)],
);

// Um cartão por agente na tela Time. Atualizado pelo orquestrador a cada volta.
export const agentes = pgTable("agentes", {
  nome: text("nome").primaryKey(), // orquestrador | backend | frontend | revisor
  tarefaId: integer("tarefa_id").references(() => tarefas.id, { onDelete: "set null" }),
  acao: text("acao"),
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true }),
});

// Linha única (id = 1): pausa geral e último contato do orquestrador.
export const agentesEstado = pgTable("agentes_estado", {
  id: integer("id").primaryKey().default(1),
  pausado: boolean("pausado").notNull().default(false),
  ultimoContato: timestamp("ultimo_contato", { withTimezone: true }),
  erro: text("erro"), // último problema informado (ex.: token do GitHub recusado)
});

export const usuarios = pgTable("usuarios", {
  id: serial("id").primaryKey(),
  nome: text("nome").notNull(),
  email: text("email").notNull().unique(),
  senhaHash: text("senha_hash").notNull(),
  papel: papel("papel").notNull().default("diretor"),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- WhatsApp (resumo para o grupo dos diretores) ----------

// Sessão do Baileys (credenciais e chaves), guardada no banco para não depender de volume no Easypanel.
export const whatsappAuth = pgTable("whatsapp_auth", {
  chave: text("chave").primaryKey(),
  valor: text("valor").notNull(),
});

// Linha única (id = 1): estado da conexão, escrito pelo worker, e configuração, escrita pela tela.
export const whatsapp = pgTable("whatsapp", {
  id: integer("id").primaryKey().default(1),
  status: text("status").notNull().default("desconectado"), // desconectado | aguardando_qr | conectado
  qr: text("qr"), // data URL da imagem do QR enquanto aguarda leitura
  numero: text("numero"),
  erro: text("erro"), // último problema de conexão, para mostrar na tela
  grupos: jsonb("grupos").$type<{ id: string; nome: string }[]>().notNull().default([]),
  grupoId: text("grupo_id"),
  grupoNome: text("grupo_nome"),
  ativo: boolean("ativo").notNull().default(false), // envio automático ligado
  hora: integer("hora").notNull().default(9),
  // Demandas pelo WhatsApp: grupo onde o Rafael manda pedidos, quem pode mandar. demandas_objetivo_id ficou sem uso (o robô pergunta o objetivo quando não sabe).
  demandasGrupoId: text("demandas_grupo_id"),
  demandasGrupoNome: text("demandas_grupo_nome"),
  demandasAtivo: boolean("demandas_ativo").notNull().default(false),
  demandasNumeros: text("demandas_numeros").notNull().default(""), // um número por linha, só dígitos
  demandasObjetivoId: integer("demandas_objetivo_id").references(() => objetivos.id, { onDelete: "set null" }),
  // Anotações do Gemini da semanal dos sócios: grupo que recebe o resumo e se o envio automático está ligado.
  reunioesGrupoId: text("reunioes_grupo_id"),
  reunioesGrupoNome: text("reunioes_grupo_nome"),
  reunioesAtivo: boolean("reunioes_ativo").notNull().default(false),
  reunioesEmails: text("reunioes_emails").notNull().default(""), // e-mails dos sócios, um por linha: só reuniões com exatamente esses convidados
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).notNull().defaultNow(),
});

export const whatsappEnvios = pgTable("whatsapp_envios", {
  id: serial("id").primaryKey(),
  enviadoEm: timestamp("enviado_em", { withTimezone: true }).notNull().defaultNow(),
  desde: date("desde").notNull(),
  texto: text("texto").notNull(),
  ok: boolean("ok").notNull(),
  erro: text("erro"),
  manual: boolean("manual").notNull().default(false),
});

// Pedido recebido no grupo de demandas. Fica "pendente" até alguém responder ok (vira tarefa) ou cancelar.
export const demandas = pgTable("demandas", {
  id: serial("id").primaryKey(),
  criadaEm: timestamp("criada_em", { withTimezone: true }).notNull().defaultNow(),
  atualizadaEm: timestamp("atualizada_em", { withTimezone: true }).notNull().defaultNow(),
  autor: text("autor").notNull(), // nome no WhatsApp ou número
  pedido: text("pedido").notNull(), // mensagens do pedido e dos ajustes, na ordem
  proposta: jsonb("proposta").$type<{ titulo: string; tipo: string; objetivo_id: number; peso: number; descricao: string }>().notNull(),
  status: text("status").notNull().default("pendente"), // pendente | criada | cancelada
  tarefaId: integer("tarefa_id").references(() => tarefas.id, { onDelete: "set null" }),
  msgId: text("msg_id"), // mensagem do robô com a proposta (para responder citando)
});

// Imagens que chegaram no grupo de demandas, guardadas até o pedido virar tarefa (aí vão para o histórico dela).
export const demandaArquivos = pgTable("demanda_arquivos", {
  id: serial("id").primaryKey(),
  demandaId: integer("demanda_id")
    .notNull()
    .references(() => demandas.id, { onDelete: "cascade" }),
  nome: text("nome").notNull(),
  tipo: text("tipo").notNull(), // image/jpeg | image/png | ...
  dados: bytea("dados").notNull(),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
});

// Mensagens do grupo de demandas guardadas por alguns minutos, para juntar o pedido inteiro (texto, áudios e prints)
// numa proposta só, em vez de responder a cada mensagem.
export const demandaMensagens = pgTable("demanda_mensagens", {
  id: serial("id").primaryKey(),
  recebidaEm: timestamp("recebida_em", { withTimezone: true }).notNull().defaultNow(),
  grupoId: text("grupo_id").notNull(),
  autor: text("autor").notNull(),
  texto: text("texto").notNull().default(""), // texto, legenda ou transcrição do áudio
  ouvido: text("ouvido"), // transcrição, quando veio de áudio
  imagemTipo: text("imagem_tipo"),
  imagem: bytea("imagem"),
  citadaId: text("citada_id"), // mensagem do robô respondida (citada), se houver
  msgId: text("msg_id"), // id da mensagem no WhatsApp (para responder citando)
});

// Mensagens do grupo de demandas já tratadas (evita tratar duas vezes quando o WhatsApp reenvia).
export const whatsappRecebidas = pgTable("whatsapp_recebidas", {
  msgId: text("msg_id").primaryKey(),
  recebidaEm: timestamp("recebida_em", { withTimezone: true }).notNull().defaultNow(),
});

// Anotações do Gemini de reuniões (semanal dos sócios), mandadas por um Google Apps Script na conta do Rafael.
// O worker do WhatsApp pede o resumo (feito pela IA) e manda no grupo dos sócios com o link do documento.
export const reunioes = pgTable("reunioes", {
  id: serial("id").primaryKey(),
  recebidaEm: timestamp("recebida_em", { withTimezone: true }).notNull().defaultNow(),
  docId: text("doc_id").notNull().unique(), // id do Google Doc (evita mandar duas vezes)
  titulo: text("titulo").notNull(),
  link: text("link").notNull(),
  texto: text("texto").notNull(), // conteúdo das anotações
  resumo: text("resumo"), // feito pela IA; null enquanto não ficou pronto
  tentativasResumo: integer("tentativas_resumo").notNull().default(0),
  status: text("status").notNull().default("recebida"), // recebida (só guardada) | pendente (vai para o grupo) | enviada | falhou
  enviadaEm: timestamp("enviada_em", { withTimezone: true }),
  erro: text("erro"),
});

// Decisões estratégicas do board (09/12, Rafael): os sócios mandam a pergunta e os materiais (pela tela Decisões
// ou com "decidir:" no grupo dos sócios no WhatsApp). O orquestrador na VPS roda o loop de decisão
// (codex-agente revisao/decidir.py) e devolve o parecer, que aparece na tela e vai resumido para o grupo.
export const decisoes = pgTable("decisoes", {
  id: serial("id").primaryKey(),
  pergunta: text("pergunta").notNull(),
  contexto: text("contexto").notNull().default(""), // texto colado pelos sócios (vira material M1)
  pesquisar: boolean("pesquisar").notNull().default(false), // busca dados na internet
  status: text("status").notNull().default("na_fila"), // na_fila | analisando | pronta | falhou
  origem: text("origem").notNull().default("painel"), // painel | whatsapp
  pedidaPor: text("pedida_por").notNull(),
  grupoId: text("grupo_id"), // WhatsApp: grupo onde responder
  msgId: text("msg_id"), // WhatsApp: mensagem do pedido (para citar)
  parecer: text("parecer"), // Markdown do juiz
  recomendacao: text("recomendacao"),
  custoUsd: text("custo_usd"),
  erro: text("erro"),
  avisoWhatsapp: text("aviso_whatsapp"), // null (não precisa) | pendente | enviado
  criadaEm: timestamp("criada_em", { withTimezone: true }).notNull().defaultNow(),
  iniciadaEm: timestamp("iniciada_em", { withTimezone: true }),
  concluidaEm: timestamp("concluida_em", { withTimezone: true }),
});

export const decisaoAnexos = pgTable(
  "decisao_anexos",
  {
    id: serial("id").primaryKey(),
    decisaoId: integer("decisao_id")
      .notNull()
      .references(() => decisoes.id, { onDelete: "cascade" }),
    nome: text("nome").notNull(),
    tipo: text("tipo").notNull(),
    tamanho: integer("tamanho").notNull(),
    dados: bytea("dados").notNull(),
    criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("decisao_anexos_decisao_idx").on(t.decisaoId)],
);

// ---------- OKRs dos sócios (30/12, Rafael) ----------
// Planejamento do ano: plano → área → objetivo → resultado-chave, com plano de ação, MRR de cada mês, textos da base
// estratégica e histórico. As médias ficam nas views v_okr_* (drizzle/0028_okrs.sql). O repositório é público: nenhum valor
// do planejamento entra no código; os dados chegam pela importação da tela (só admin).
export const okrPlanos = pgTable("okr_planos", {
  id: serial("id").primaryKey(),
  ano: integer("ano").notNull().unique(),
  nome: text("nome").notNull(),
  pessoas: text("pessoas").array().notNull().default([]),
  metaValor: doublePrecision("meta_valor").notNull(), // MRR em reais
  metaPrazo: date("meta_prazo").notNull(),
  metaClientes: integer("meta_clientes"),
  metaTicket: doublePrecision("meta_ticket"),
  pessimista: doublePrecision("pessimista").notNull(), // MRR em dezembro
  realista: doublePrecision("realista").notNull(),
  otimista: doublePrecision("otimista").notNull(),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
});

export const okrAreas = pgTable("okr_areas", {
  id: serial("id").primaryKey(),
  planoId: integer("plano_id").notNull().references(() => okrPlanos.id, { onDelete: "cascade" }),
  nome: text("nome").notNull(),
  responsavel: text("responsavel"),
  ordem: integer("ordem").notNull().default(0),
});

export const okrObjetivos = pgTable("okr_objetivos", {
  id: serial("id").primaryKey(),
  areaId: integer("area_id").notNull().references(() => okrAreas.id, { onDelete: "cascade" }),
  texto: text("texto").notNull(),
  prazo: date("prazo"),
  ordem: integer("ordem").notNull().default(0),
  arquivado: boolean("arquivado").notNull().default(false),
});

export const okrResultados = pgTable("okr_resultados", {
  id: serial("id").primaryKey(),
  objetivoId: integer("objetivo_id").notNull().references(() => okrObjetivos.id, { onDelete: "cascade" }),
  texto: text("texto").notNull(),
  pct: smallint("pct").notNull().default(0),
  status: text("status").notNull().default("nao_comecou"), // nao_comecou | em_andamento | em_risco | concluido
  proximo: text("proximo"), // próximo passo
  prazo: date("prazo"),
  responsavel: text("responsavel"), // nulo = o da área
  lembrete: boolean("lembrete").notNull().default(false), // anotação que ainda não dá para medir: fora da média
  ordem: integer("ordem").notNull().default(0),
  arquivado: boolean("arquivado").notNull().default(false),
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true }),
  atualizadoPor: text("atualizado_por"),
});

export const okrAcoes = pgTable("okr_acoes", {
  id: serial("id").primaryKey(),
  planoId: integer("plano_id").notNull().references(() => okrPlanos.id, { onDelete: "cascade" }),
  areaId: integer("area_id").references(() => okrAreas.id, { onDelete: "set null" }),
  resultadoId: integer("resultado_id").references(() => okrResultados.id, { onDelete: "set null" }),
  texto: text("texto").notNull(),
  quem: text("quem").array().notNull().default([]),
  status: text("status").notNull().default("nao_comecou"),
  prioridade: smallint("prioridade"), // 1 alta, 2 média, 3 baixa
  mes: text("mes"), // AAAA-MM
  frequencia: text("frequencia"),
  porque: text("porque"),
  como: text("como"),
  quanto: text("quanto"),
  arquivado: boolean("arquivado").notNull().default(false),
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true }),
  atualizadoPor: text("atualizado_por"),
});

export const okrMrr = pgTable(
  "okr_mrr",
  {
    id: serial("id").primaryKey(),
    planoId: integer("plano_id").notNull().references(() => okrPlanos.id, { onDelete: "cascade" }),
    mes: text("mes").notNull(), // AAAA-MM
    valor: doublePrecision("valor").notNull(),
    clientes: integer("clientes"),
    arquivado: boolean("arquivado").notNull().default(false),
    atualizadoEm: timestamp("atualizado_em", { withTimezone: true }),
    atualizadoPor: text("atualizado_por"),
  },
  (t) => [uniqueIndex("okr_mrr_mes_idx").on(t.planoId, t.mes)],
);

export const okrTextos = pgTable(
  "okr_textos",
  {
    id: serial("id").primaryKey(),
    planoId: integer("plano_id").notNull().references(() => okrPlanos.id, { onDelete: "cascade" }),
    chave: text("chave").notNull(), // ver BASE em src/lib/okrRotulos.ts
    texto: text("texto").notNull().default(""),
    atualizadoEm: timestamp("atualizado_em", { withTimezone: true }),
    atualizadoPor: text("atualizado_por"),
  },
  (t) => [uniqueIndex("okr_textos_chave_idx").on(t.planoId, t.chave)],
);

export const okrHistorico = pgTable(
  "okr_historico",
  {
    id: serial("id").primaryKey(),
    planoId: integer("plano_id").notNull().references(() => okrPlanos.id, { onDelete: "cascade" }),
    em: timestamp("em", { withTimezone: true }).notNull().defaultNow(),
    autor: text("autor").notNull(),
    acao: text("acao").notNull(), // criou | atualizou | retirou | desfez | importou
    tipo: text("tipo").notNull(),
    registroId: integer("registro_id"),
    nome: text("nome").notNull(),
    mudancas: jsonb("mudancas").$type<{ campo: string; de: string; para: string }[]>().notNull().default([]),
    antes: jsonb("antes").$type<Record<string, unknown> | null>(), // valores anteriores, para desfazer
    desfeito: boolean("desfeito").notNull().default(false),
  },
  (t) => [index("okr_historico_plano_idx").on(t.planoId, t.em)],
);

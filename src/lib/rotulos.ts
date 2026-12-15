// Nomes e cores exibidos nas telas. Os valores vêm das views do banco.

export const STATUS_TAREFA = [
  ["a_fazer", "A fazer"],
  ["fazendo", "Fazendo"],
  ["em_validacao", "Em validação"],
  ["bloqueada", "Bloqueada"],
  ["concluida", "Concluída"],
  ["cancelada", "Cancelada"],
] as const;
export type StatusTarefa = (typeof STATUS_TAREFA)[number][0];
export const nomeStatusTarefa = Object.fromEntries(STATUS_TAREFA) as Record<StatusTarefa, string>;

export const SITUACAO_TAREFA: Record<string, { nome: string; cor: string }> = {
  em_dia: { nome: "Em dia", cor: "ok" },
  em_risco: { nome: "Em risco", cor: "warn" },
  atrasada: { nome: "Atrasada", cor: "late" },
  concluida: { nome: "Concluída", cor: "done" },
  cancelada: { nome: "Cancelada", cor: "mute" },
};

export const STATUS_OBJETIVO: Record<string, { nome: string; cor: string }> = {
  em_dia: { nome: "Em dia", cor: "ok" },
  em_risco: { nome: "Em risco", cor: "warn" },
  atrasado: { nome: "Atrasado", cor: "late" },
  entregue: { nome: "Entregue", cor: "done" },
  adiado: { nome: "Adiado", cor: "mute" },
  cancelado: { nome: "Cancelado", cor: "mute" },
};

export const FASES = {
  interna: [
    { k: "entregue", nome: "Entregue", sub: "Já está no produto" },
    { k: "em_andamento", nome: "Em andamento", sub: "Sendo construído ou validado" },
    { k: "previsto", nome: "Previsto", sub: "Ainda não começou" },
  ],
  publica: [
    { k: "entregue", nome: "Disponível agora", sub: "Você já pode usar" },
    { k: "em_andamento", nome: "Em construção", sub: "Estamos trabalhando nisso" },
    { k: "previsto", nome: "Em breve", sub: "No nosso plano" },
  ],
} as const;

export const MARCACOES = [
  ["adiado", "Adiado"],
  ["a_confirmar", "A confirmar"],
  ["a_rever", "A rever"],
  ["cancelado", "Cancelado"],
] as const;
export const nomeMarcacao = Object.fromEntries(MARCACOES) as Record<string, string>;

export const TIPOS = [
  ["funcionalidade", "Funcionalidade nova"],
  ["melhoria", "Melhoria"],
  ["correcao", "Correção ou dívida técnica"],
] as const;

export const PESOS = [
  [1, "P (pequena)"],
  [2, "M (média)"],
  [3, "G (grande)"],
] as const;
export const letraPeso: Record<number, string> = { 1: "P", 2: "M", 3: "G" };

export function dataBR(d: string | null | undefined) {
  if (!d) return "";
  const [a, m, dia] = d.slice(0, 10).split("-");
  return `${dia}/${m}/${a}`;
}

/** Data de hoje (AAAA-MM-DD) no fuso de São Paulo, igual à função hoje() do banco. */
export function hojeSP(base = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(base);
}

/** Dias corridos de `de` até `ate` (negativo se `ate` já passou). */
export function diasEntre(de: string, ate: string) {
  return Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000);
}

export function somarDias(d: string, n: number) {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

/** Data de n dias úteis depois (seg a sex), em AAAA-MM-DD. */
export function diasUteisDepois(d: string, n: number) {
  let atual = d;
  let faltam = n;
  while (faltam > 0) {
    atual = somarDias(atual, 1);
    const dia = new Date(`${atual}T12:00:00Z`).getUTCDay();
    if (dia !== 0 && dia !== 6) faltam--;
  }
  return atual;
}

/** Data de n dias úteis antes (seg a sex), em AAAA-MM-DD. */
export function diasUteisAtras(d: string, n: number) {
  let atual = d;
  let faltam = n;
  while (faltam > 0) {
    atual = somarDias(atual, -1);
    const dia = new Date(`${atual}T12:00:00Z`).getUTCDay();
    if (dia !== 0 && dia !== 6) faltam--;
  }
  return atual;
}

export const COR_SAUDE: Record<string, { nome: string; emoji: string; frase: string }> = {
  verde: { nome: "Saudável", emoji: "🟢", frase: "Todos os objetivos em dia" },
  amarelo: { nome: "Atenção", emoji: "🟡", frase: "Roadmap pede atenção" },
  vermelho: { nome: "Crítico", emoji: "🔴", frase: "Roadmap com atrasos importantes" },
};

// ---------- Time de agentes ----------

/**
 * Etapas de uma tarefa no time de agentes. `vez` diz quem precisa agir:
 * "agentes" (o orquestrador pega na próxima volta), "rafael" (espera alguém no painel)
 * ou "ninguem" (espera o horário da próxima atualização).
 * A lista de chaves precisa bater com a CHECK da migration 0020_teste_automatico.
 * Depois do PR para a hmg: pronto_validar (merge na hmg) → testando_hmg (um agente roda o roteiro na hmg,
 * com prints; só quando o orquestrador tem o teste automático ligado) → em_homologacao (Rafael confere e aprova) →
 * na_atualizacao (espera a próxima atualização em lote; ver AGENDA_ATUALIZACAO) → conferir_producao
 * (Rafael confere no app de verdade e confirma) → concluída.
 * Urgente (fora do lote): em_homologacao → para_producao (agente monta o PR só com esta mudança) →
 * pronto_producao (Rafael faz o merge) → conferir_producao.
 */
export const ETAPAS_AGENTE = {
  na_fila: { nome: "Na fila", vez: "agentes", cor: "mute" },
  spec: { nome: "Escrevendo a spec", vez: "agentes", cor: "ok" },
  aguardando_ok: { nome: "Spec para aprovar", vez: "rafael", cor: "warn" },
  aprovada: { nome: "Spec aprovada", vez: "agentes", cor: "ok" },
  codando: { nome: "Programando", vez: "agentes", cor: "ok" },
  em_revisao: { nome: "Em revisão", vez: "agentes", cor: "ok" },
  ajuste: { nome: "Ajuste pedido", vez: "agentes", cor: "ok" },
  pronto_validar: { nome: "PR para a homologação", vez: "rafael", cor: "done" },
  testando_hmg: { nome: "Teste automático na homologação", vez: "agentes", cor: "ok" },
  em_homologacao: { nome: "Na homologação: testar", vez: "rafael", cor: "warn" },
  na_atualizacao: { nome: "Na próxima atualização", vez: "ninguem", cor: "done" },
  // 15/12 (Rafael): já na homologação, mas só vai para produção quando todo o objetivo (grupo) estiver pronto.
  guardada: { nome: "Guardada até o grupo ficar pronto", vez: "ninguem", cor: "mute" },
  para_producao: { nome: "Urgente: preparando a produção", vez: "agentes", cor: "ok" },
  pronto_producao: { nome: "PR de produção para aprovar", vez: "rafael", cor: "done" },
  conferir_producao: { nome: "Conferir em produção", vez: "rafael", cor: "warn" },
  bloqueado: { nome: "Precisa de você", vez: "rafael", cor: "late" },
} as const satisfies Record<string, { nome: string; vez: "agentes" | "rafael" | "ninguem"; cor: string }>;
export type EtapaAgente = keyof typeof ETAPAS_AGENTE;

// ---------- Atualização em lote (06/12, Rafael) ----------

/**
 * Quando as tarefas aprovadas na homologação sobem juntas para produção. Horário de São Paulo.
 * dias: 0 = domingo (terça e sexta). Às `horaMontar` um agente junta as tarefas num PR só;
 * o Rafael aprova o pacote e às `horaPublicar` o orquestrador faz o merge, se os testes passarem.
 */
export const AGENDA_ATUALIZACAO = { dias: [2, 5], horaMontar: 12, horaPublicar: 22 };
export type AgendaAtualizacao = typeof AGENDA_ATUALIZACAO;

const NOME_DIA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** Dia da semana e hora em São Paulo (UTC-3, sem horário de verão desde 2019). */
export function agoraSP(d = new Date()) {
  const sp = new Date(d.getTime() - 3 * 3600_000);
  return { dia: sp.getUTCDay(), hora: sp.getUTCHours(), data: sp.toISOString().slice(0, 10) };
}

/** Próximo horário de publicação depois de `agora` (ex.: sexta 22h). */
export function proximaJanela(agora = new Date(), agenda: AgendaAtualizacao = AGENDA_ATUALIZACAO) {
  for (let i = 0; i <= 7; i++) {
    const { dia, data } = agoraSP(new Date(agora.getTime() + i * 86400_000));
    if (!agenda.dias.includes(dia)) continue;
    const j = new Date(`${data}T${String(agenda.horaPublicar).padStart(2, "0")}:00:00-03:00`);
    if (j.getTime() > agora.getTime()) return j;
  }
  throw new Error("Agenda da atualização sem dias");
}

/** Já passou da hora de montar o pacote de hoje? (dia de atualização, entre a hora de montar e a de publicar) */
export function horaDeMontar(agora = new Date(), agenda: AgendaAtualizacao = AGENDA_ATUALIZACAO) {
  const { dia, hora } = agoraSP(agora);
  return agenda.dias.includes(dia) && hora >= agenda.horaMontar && hora < agenda.horaPublicar;
}

/** "sexta, 12/12 às 22h" */
export function janelaBR(d: string | Date) {
  const x = new Date(d);
  const { dia } = agoraSP(x);
  const data = x.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
  const hora = x.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).replace(":00", "h");
  return `${NOME_DIA[dia]}, ${data} às ${hora}`;
}

export const STATUS_ATUALIZACAO: Record<string, { nome: string; cor: string }> = {
  montar: { nome: "Esperando um agente montar", cor: "mute" },
  montando: { nome: "Um agente está montando", cor: "ok" },
  pronta: { nome: "Pronta: falta sua aprovação", cor: "warn" },
  aprovada: { nome: "Aprovada: sobe no horário", cor: "done" },
  publicada: { nome: "Publicada", cor: "done" },
  travada: { nome: "Parou: precisa de você", cor: "late" },
  cancelada: { nome: "Cancelada", cor: "mute" },
  desfazer: { nome: "Desfazendo", cor: "late" },
  desfeita: { nome: "Desfeita", cor: "mute" },
};

// Teste automático em produção (14/12), por tarefa. "pulado" (tarefas de antes do teste existir) não aparece.
export const TESTE_PRODUCAO: Record<string, { nome: string; cor: string }> = {
  esperando: { nome: "⏳ Teste em produção em breve", cor: "mute" },
  testando: { nome: "🧪 Testando em produção", cor: "ok" },
  passou: { nome: "✅ Passou em produção", cor: "done" },
  falhou: { nome: "❌ Falhou em produção", cor: "late" },
  nao_testou: { nome: "⚠️ Robô não testou", cor: "warn" },
};

export const NOMES_AGENTES: Record<string, string> = {
  orquestrador: "Orquestrador",
  backend: "Backend",
  frontend: "Frontend",
  revisor: "Revisor/QA",
  testador: "Testador",
};

export function dataHoraBR(d: string | Date | null | undefined) {
  if (!d) return "";
  return new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Tamanho de arquivo para as telas: "850 KB", "2,4 MB". */
export function tamanhoLegivel(b: number) {
  return b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

/** Separador de dia no histórico: "Hoje", "Ontem" ou "domingo, 30 de novembro". */
export function diaBR(d: string | Date, hoje = hojeSP()) {
  const dia = hojeSP(new Date(d));
  if (dia === hoje) return "Hoje";
  if (dia === somarDias(hoje, -1)) return "Ontem";
  const s = new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function horaBR(d: string | Date) {
  return new Date(d).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
}

/** "agora", "há 5 min", "há 3 h", "há 2 dias". */
export function haQuantoTempo(d: string | Date | null | undefined, agora = Date.now()) {
  if (!d) return "";
  const min = Math.max(0, Math.round((agora - new Date(d).getTime()) / 60000));
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const dias = Math.round(h / 24);
  return `há ${dias} ${dias === 1 ? "dia" : "dias"}`;
}

/**
 * Colunas do quadro do time de agentes, na ordem do fluxo combinado (da tarefa enviada até produção).
 * "humano": a coluna depende do Rafael para andar. Ajuste pedido antes da spec aprovada volta para a spec.
 * "Precisa de você" (bloqueado) fica numa faixa própria, acima do quadro.
 */
export const FLUXO_AGENTES = [
  { chave: "fila", nome: "Na fila", dica: "Esperando um agente pegar", humano: false },
  { chave: "spec", nome: "Escrevendo a spec", dica: "O plano do que vai ser feito", humano: false },
  { chave: "aprovar", nome: "Aprovar a spec", dica: "Sua vez: leia e aprove ou peça ajuste", humano: true },
  { chave: "codigo", nome: "Programando", dica: "Os agentes estão fazendo", humano: false },
  { chave: "revisao", nome: "Em revisão", dica: "O revisor confere e testa", humano: false },
  { chave: "teste", nome: "Teste automático", dica: "Um agente testa na homologação e anexa os prints", humano: false },
  { chave: "homologacao", nome: "Testar na homologação", dica: "Sua vez: merge na homologação, confira o teste (ou teste) e aprove", humano: true },
  { chave: "atualizacao", nome: "Próxima atualização", dica: "Sobem juntas na terça ou na sexta, às 22h", humano: false },
  { chave: "preparar", nome: "Urgente: preparando", dica: "Um agente monta o PR só com esta mudança", humano: false },
  { chave: "publicar", nome: "Urgente: aprovar", dica: "Sua vez: faça o merge do PR de produção", humano: true },
  { chave: "conferir", nome: "Conferir em produção", dica: "Sua vez: veja no app de verdade e confirme", humano: true },
  { chave: "producao", nome: "Em produção", dica: "Conferidas nos últimos 14 dias", humano: false },
] as const;
export type ColunaFluxo = (typeof FLUXO_AGENTES)[number]["chave"];

/** Em qual coluna do fluxo a tarefa está. null = travada (bloqueado) ou fora do time. */
export function colunaDoFluxo(
  t: { etapa_agente: EtapaAgente | null; status: string; esperando_titulo?: string | null },
  specAprovada: boolean,
): ColunaFluxo | null {
  if (!t.etapa_agente) return t.status === "concluida" ? "producao" : null;
  // Parte que espera outra entrar na homologação: ninguém está programando ela ainda (15/12, Rafael).
  if (t.etapa_agente === "aprovada" && t.esperando_titulo) return "fila";
  switch (t.etapa_agente) {
    case "na_fila":
      return "fila";
    case "spec":
      return "spec";
    case "aguardando_ok":
      return "aprovar";
    case "ajuste":
      return specAprovada ? "codigo" : "spec";
    case "aprovada":
    case "codando":
      return "codigo";
    case "em_revisao":
      return "revisao";
    case "testando_hmg":
      return "teste";
    case "pronto_validar":
    case "em_homologacao":
      return "homologacao";
    case "na_atualizacao":
      return "atualizacao";
    case "para_producao":
      return "preparar";
    case "pronto_producao":
      return "publicar";
    case "conferir_producao":
      return "conferir";
    default:
      return null;
  }
}

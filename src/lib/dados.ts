// Leitura das views e escrita nas tabelas. Usado pelas telas, pelas server actions e pela API.
import { db } from "./db";
import { hashSenha } from "../../scripts/lib/senha.mjs";
import {
  AGENDA_ATUALIZACAO,
  ETAPAS_AGENTE,
  STATUS_TAREFA,
  agoraSP,
  horaDeMontar,
  proximaJanela,
  type AgendaAtualizacao,
  type EtapaAgente,
  type StatusTarefa,
} from "./rotulos";

export type Area = { id: number; nome: string; ordem: number; icone: string | null; pct: number; objetivos: number; entregues: number };

export type Objetivo = {
  id: number;
  area_id: number;
  area_nome: string;
  area_ordem: number;
  area_icone: string | null;
  nome: string;
  tipo: string;
  prioridade: string;
  responsavel: string | null;
  inicio_previsto: string | null;
  prazo: string | null;
  iniciado_em: string | null;
  entregue_em: string | null;
  descricao_publica: string | null;
  beneficios: string | null;
  publico: boolean;
  marcacao: string | null;
  nota_interna: string | null;
  pct: number;
  pct_esperado: number | null;
  status: string;
  fase: string;
  tarefas_total: number;
  tarefas_concluidas: number;
  tarefas_atrasadas: number;
  tarefas_bloqueadas: number;
  tarefas_abertas: number;
  tarefas_novas: number;
  /** Sem prazo ou sem tarefas: não dá para medir o ritmo. */
  falta_planejar: boolean;
  /** Tarefas abertas com prazo depois do prazo do objetivo. */
  tarefas_depois_do_prazo: number;
};

export type Tarefa = {
  id: number;
  objetivo_id: number;
  objetivo_nome: string;
  titulo: string;
  status: StatusTarefa;
  peso: number;
  responsavel: string | null;
  prazo: string | null;
  iniciada_em: string | null;
  concluida_em: string | null;
  link: string | null;
  situacao: string;
  sem_prazo: boolean;
  descricao: string | null;
  etapa_agente: EtapaAgente | null;
  agente: string | null;
  atualizacao_id: number | null;
  tarefa_mae_id: number | null;
  espera_tarefa_id: number | null;
  teste_producao: TesteProducao | null;
  /** Ficou fora do último pacote (15/12): o motivo dado pelo agente. Continua aprovada, esperando o próximo. */
  fora_motivo: string | null;
  fora_em: string | null;
};

/** Teste automático em produção (14/12): ver proximoTesteProducao. */
export type TesteProducao = "esperando" | "testando" | "passou" | "falhou" | "nao_testou" | "pulado";

export async function listarAreas() {
  return db()<Area[]>`SELECT v.*, a.icone FROM v_areas v JOIN areas a USING (id) ORDER BY v.ordem, v.nome`;
}

export async function listarObjetivos() {
  return db()<Objetivo[]>`
    SELECT o.*, a.icone AS area_icone, ob.beneficios
    FROM v_objetivos o JOIN areas a ON a.id = o.area_id JOIN objetivos ob ON ob.id = o.id
    ORDER BY o.area_ordem, o.prioridade, o.nome`;
}

/** Roadmap público: só o que está marcado como público, sem cancelados nem notas internas. */
export async function listarObjetivosPublicos() {
  return db()<
    Pick<Objetivo, "id" | "nome" | "tipo" | "area_nome" | "area_ordem" | "area_icone" | "descricao_publica" | "beneficios" | "fase" | "entregue_em">[]
  >`
    SELECT o.id, o.nome, o.tipo, o.area_nome, o.area_ordem, a.icone AS area_icone, o.descricao_publica, ob.beneficios, o.fase, o.entregue_em
    FROM v_objetivos o JOIN areas a ON a.id = o.area_id JOIN objetivos ob ON ob.id = o.id
    WHERE o.publico AND o.status <> 'cancelado'
    ORDER BY o.area_ordem, o.nome`;
}

export async function buscarObjetivo(id: number) {
  const [o] = await db()<Objetivo[]>`SELECT v.*, ob.beneficios FROM v_objetivos v JOIN objetivos ob ON ob.id = v.id WHERE v.id = ${id}`;
  return o ?? null;
}

// Colunas novas (descrição e etapa dos agentes) vêm da tabela; a view v_tarefas guarda as colunas de quando foi criada.
const camposTarefa = () => db()`t.id, t.objetivo_id, o.nome AS objetivo_nome, t.titulo, t.status, t.peso, t.responsavel,
           t.prazo, t.iniciada_em, t.concluida_em, t.link, t.situacao, t.sem_prazo, tt.descricao, tt.etapa_agente, tt.agente, tt.atualizacao_id,
           tt.tarefa_mae_id, tt.espera_tarefa_id, tt.teste_producao, tt.fora_motivo, tt.fora_em`;

export async function listarTarefas(filtro: { objetivoId?: number } = {}) {
  const sql = db();
  return sql<Tarefa[]>`
    SELECT ${camposTarefa()}
    FROM v_tarefas t JOIN objetivos o ON o.id = t.objetivo_id JOIN tarefas tt ON tt.id = t.id
    WHERE ${filtro.objetivoId ? sql`t.objetivo_id = ${filtro.objetivoId}` : sql`TRUE`}
    ORDER BY t.prazo NULLS LAST, t.id`;
}

export async function buscarTarefa(id: number) {
  const [t] = await db()<Tarefa[]>`
    SELECT ${camposTarefa()}
    FROM v_tarefas t JOIN objetivos o ON o.id = t.objetivo_id JOIN tarefas tt ON tt.id = t.id WHERE t.id = ${id}`;
  return t ?? null;
}

/** Concluídas e entregues nos últimos 7 dias (pauta da reunião de sexta). */
export async function novidadesDaSemana() {
  const sql = db();
  const tarefas = await sql<{ titulo: string; objetivo_nome: string; concluida_em: string }[]>`
    SELECT t.titulo, o.nome AS objetivo_nome, t.concluida_em
    FROM tarefas t JOIN objetivos o ON o.id = t.objetivo_id
    WHERE t.status = 'concluida' AND t.concluida_em > hoje() - 7
    ORDER BY t.concluida_em DESC`;
  const objetivos = await sql<{ nome: string; entregue_em: string }[]>`
    SELECT nome, entregue_em FROM v_objetivos
    WHERE status = 'entregue' AND entregue_em > hoje() - 7
    ORDER BY entregue_em DESC`;
  return { tarefas, objetivos };
}

// ---------- validação e escrita ----------

export class ErroValidacao extends Error {}

const STATUS_VALIDOS = new Set<string>(STATUS_TAREFA.map(([k]) => k));
const DATA = /^\d{4}-\d{2}-\d{2}$/;

function data(v: unknown, campo: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !DATA.test(v) || Number.isNaN(Date.parse(v))) {
    throw new ErroValidacao(`${campo}: use o formato AAAA-MM-DD`);
  }
  return v;
}
function texto(v: unknown, max = 500): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
}
function link(v: unknown): string | null {
  const s = texto(v, 1000);
  if (s && !/^https?:\/\//i.test(s)) throw new ErroValidacao("Link: use um endereço http(s)");
  return s;
}

export type DadosTarefa = {
  objetivo_id?: unknown;
  titulo?: unknown;
  status?: unknown;
  peso?: unknown;
  responsavel?: unknown;
  prazo?: unknown;
  link?: unknown;
  descricao?: unknown;
};

function normalizarTarefa(d: DadosTarefa, parcial: boolean) {
  const out: Record<string, unknown> = {};
  if (!parcial || d.objetivo_id !== undefined) {
    const id = Number(d.objetivo_id);
    if (!Number.isInteger(id) || id <= 0) throw new ErroValidacao("Escolha o objetivo da tarefa");
    out.objetivo_id = id;
  }
  if (!parcial || d.titulo !== undefined) {
    const t = texto(d.titulo, 300);
    if (!t) throw new ErroValidacao("A tarefa precisa de um título");
    out.titulo = t;
  }
  if (d.status !== undefined) {
    if (!STATUS_VALIDOS.has(String(d.status))) throw new ErroValidacao("Status inválido");
    out.status = String(d.status);
  }
  if (d.peso !== undefined) {
    const p = Number(d.peso);
    if (![1, 2, 3].includes(p)) throw new ErroValidacao("Peso deve ser 1 (P), 2 (M) ou 3 (G)");
    out.peso = p;
  }
  if (d.responsavel !== undefined) out.responsavel = texto(d.responsavel, 100);
  if (d.prazo !== undefined) out.prazo = data(d.prazo, "Prazo");
  if (d.link !== undefined) out.link = link(d.link);
  if (d.descricao !== undefined) out.descricao = texto(d.descricao, 10000);
  return out;
}

/** Prazo é obrigatório a partir de "Fazendo" (regra aprovada na proposta). */
function conferirPrazo(status: string, prazo: unknown) {
  if (!["a_fazer", "concluida", "cancelada"].includes(status) && !prazo) {
    throw new ErroValidacao("Defina o prazo antes de mover a tarefa para esse status");
  }
}

// Datas de início e conclusão acompanham o status.
const DATAS_POR_STATUS = (s: string) => db()`
  iniciada_em = CASE WHEN ${s} NOT IN ('a_fazer', 'cancelada') THEN COALESCE(iniciada_em, hoje()) ELSE iniciada_em END,
  concluida_em = CASE WHEN ${s} = 'concluida' THEN COALESCE(concluida_em, hoje()) ELSE NULL END`;

export async function criarTarefa(d: DadosTarefa) {
  const v = normalizarTarefa(d, false);
  const status = (v.status as string) ?? "a_fazer";
  conferirPrazo(status, v.prazo);
  const sql = db();
  const [row] = await sql<{ id: number }[]>`INSERT INTO tarefas ${sql({ ...v, status })} RETURNING id`;
  await sql`UPDATE tarefas SET ${DATAS_POR_STATUS(status)} WHERE id = ${row.id}`;
  return row.id;
}

export async function atualizarTarefa(id: number, d: DadosTarefa) {
  const v = normalizarTarefa(d, true);
  const atual = await buscarTarefa(id);
  if (!atual) throw new ErroValidacao("Tarefa não encontrada");
  const status = (v.status as string) ?? atual.status;
  conferirPrazo(status, "prazo" in v ? v.prazo : atual.prazo);
  const sql = db();
  // Concluída ou cancelada sai do time de agentes.
  if (["concluida", "cancelada"].includes(status) && atual.etapa_agente) {
    Object.assign(v, { etapa_agente: null, agente: null });
  }
  if (Object.keys(v).length) await sql`UPDATE tarefas SET ${sql(v)} WHERE id = ${id}`;
  await sql`UPDATE tarefas SET ${DATAS_POR_STATUS(status)} WHERE id = ${id}`;
}

export async function excluirTarefa(id: number) {
  await db()`DELETE FROM tarefas WHERE id = ${id}`;
}

export type DadosObjetivo = Record<string, unknown>;

export async function salvarObjetivo(id: number | null, d: DadosObjetivo) {
  const area = Number(d.area_id);
  if (!Number.isInteger(area) || area <= 0) throw new ErroValidacao("Escolha a área");
  const nome = texto(d.nome, 200);
  if (!nome) throw new ErroValidacao("O objetivo precisa de um nome");
  const tipo = String(d.tipo ?? "funcionalidade");
  if (!["funcionalidade", "melhoria", "correcao"].includes(tipo)) throw new ErroValidacao("Tipo inválido");
  const prioridade = String(d.prioridade ?? "P2");
  if (!["P1", "P2", "P3"].includes(prioridade)) throw new ErroValidacao("Prioridade inválida");
  const marcacao = d.marcacao ? String(d.marcacao) : null;
  if (marcacao && !["adiado", "a_confirmar", "a_rever", "cancelado"].includes(marcacao)) {
    throw new ErroValidacao("Marcação inválida");
  }
  const v = {
    area_id: area,
    nome,
    tipo,
    prioridade,
    responsavel: texto(d.responsavel, 100),
    inicio_previsto: data(d.inicio_previsto, "Início previsto"),
    prazo: data(d.prazo, "Prazo"),
    iniciado_em: data(d.iniciado_em, "Iniciado em"),
    entregue_em: data(d.entregue_em, "Entregue em"),
    descricao_publica: texto(d.descricao_publica, 500),
    beneficios: beneficios(d.beneficios),
    publico: d.publico === true || d.publico === "on" || d.publico === "true",
    marcacao,
    nota_interna: texto(d.nota_interna, 2000),
  };
  if (v.inicio_previsto && v.prazo && v.prazo < v.inicio_previsto) {
    throw new ErroValidacao("O prazo não pode ser antes do início previsto");
  }
  const sql = db();
  if (id) {
    await sql`UPDATE objetivos SET ${sql(v)} WHERE id = ${id}`;
    return id;
  }
  const [row] = await sql<{ id: number }[]>`INSERT INTO objetivos ${sql(v)} RETURNING id`;
  return row.id;
}

/** Até 3 benefícios, um por linha, sem marcadores digitados (•, -, *). */
function beneficios(v: unknown) {
  const linhas = String(v ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[•\-*·]\s*/, "").trim())
    .filter(Boolean);
  if (linhas.length > 3) throw new ErroValidacao("Use no máximo 3 benefícios, um por linha");
  if (linhas.some((l) => l.length > 100)) throw new ErroValidacao("Cada benefício pode ter até 100 caracteres");
  return linhas.length ? linhas.join("\n") : null;
}

export async function marcarEntregue(id: number, entregue: boolean) {
  await db()`UPDATE objetivos SET entregue_em = ${entregue ? db()`hoje()` : null} WHERE id = ${id}`;
}

/** Apaga o objetivo e todas as tarefas dele (cascade). */
export async function excluirObjetivo(id: number) {
  await db()`DELETE FROM objetivos WHERE id = ${id}`;
}

// ---------- usuários ----------

export type Papel = "admin" | "diretor";
export type UsuarioLista = { id: number; nome: string; email: string; papel: Papel; criado_em: string };

export async function listarUsuarios() {
  return db()<UsuarioLista[]>`SELECT id, nome, email, papel, criado_em::text FROM usuarios ORDER BY papel, nome`;
}

function papelValido(p: unknown): Papel {
  if (p !== "admin" && p !== "diretor") throw new ErroValidacao("Perfil inválido");
  return p;
}

export async function criarUsuario(d: Record<string, unknown>) {
  const nome = texto(d.nome, 100);
  const email = String(d.email ?? "").trim().toLowerCase();
  const senha = String(d.senha ?? "");
  const papel = papelValido(d.papel);
  if (!nome) throw new ErroValidacao("Informe o nome");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroValidacao("E-mail inválido");
  if (senha.length < 8) throw new ErroValidacao("A senha precisa ter 8 caracteres ou mais");
  const [existe] = await db()`SELECT 1 FROM usuarios WHERE email = ${email}`;
  if (existe) throw new ErroValidacao("Já existe um usuário com esse e-mail");
  await db()`INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (${nome}, ${email}, ${hashSenha(senha)}, ${papel})`;
}

/** Muda perfil e, se vier preenchida, a senha. Não deixa o sistema sem nenhum admin. */
export async function atualizarUsuario(id: number, d: Record<string, unknown>) {
  const papel = papelValido(d.papel);
  const senha = String(d.senha ?? "");
  if (senha && senha.length < 8) throw new ErroValidacao("A senha precisa ter 8 caracteres ou mais");
  const sql = db();
  await sql.begin(async (tx) => {
    await tx`UPDATE usuarios SET papel = ${papel} WHERE id = ${id}`;
    if (senha) await tx`UPDATE usuarios SET senha_hash = ${hashSenha(senha)} WHERE id = ${id}`;
    const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM usuarios WHERE papel = 'admin'`;
    if (n === 0) throw new ErroValidacao("O sistema precisa de pelo menos um admin");
  });
}

export async function excluirUsuario(id: number, quemPede: number) {
  if (id === quemPede) throw new ErroValidacao("Você não pode excluir o próprio usuário");
  const sql = db();
  await sql.begin(async (tx) => {
    await tx`DELETE FROM usuarios WHERE id = ${id}`;
    const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM usuarios WHERE papel = 'admin'`;
    if (n === 0) throw new ErroValidacao("O sistema precisa de pelo menos um admin");
  });
}

// ---------- áreas ----------

function dadosArea(d: Record<string, unknown>) {
  const nome = texto(d.nome, 80);
  if (!nome) throw new ErroValidacao("A área precisa de um nome");
  const ordem = Number(d.ordem ?? 0);
  if (!Number.isInteger(ordem) || ordem < 0 || ordem > 999) throw new ErroValidacao("Ordem deve ser um número de 0 a 999");
  return { nome, ordem, icone: texto(d.icone, 60) };
}

async function nomeLivre(nome: string, id: number | null) {
  const [r] = await db()`SELECT 1 FROM areas WHERE lower(nome) = lower(${nome}) AND id <> ${id ?? 0}`;
  if (r) throw new ErroValidacao(`Já existe uma área chamada ${nome}`);
}

export async function criarArea(d: Record<string, unknown>) {
  const v = dadosArea(d);
  await nomeLivre(v.nome, null);
  const sql = db();
  await sql`INSERT INTO areas ${sql(v)}`;
}

export async function atualizarArea(id: number, d: Record<string, unknown>) {
  const v = dadosArea(d);
  await nomeLivre(v.nome, id);
  const sql = db();
  await sql`UPDATE areas SET ${sql(v)} WHERE id = ${id}`;
}

/** Só apaga área vazia; objetivos precisam ser movidos ou excluídos antes. */
export async function excluirArea(id: number) {
  const [{ n }] = await db()<{ n: number }[]>`SELECT count(*)::int AS n FROM objetivos WHERE area_id = ${id}`;
  if (n > 0) throw new ErroValidacao(`A área ainda tem ${n} objetivo(s). Mova ou exclua os objetivos antes.`);
  await db()`DELETE FROM areas WHERE id = ${id}`;
}

// ---------- saúde e resumo ----------

export type Saude = {
  objetivos: number;
  /** Objetivos com prazo e tarefas (em dia + em risco + atrasados). */
  medidos: number;
  em_dia: number;
  em_risco: number;
  atrasados: number;
  atrasados_p1: number;
  a_planejar: number;
  tarefas: number;
  tarefas_concluidas: number;
  tarefas_atrasadas: number;
  tarefas_bloqueadas: number;
  pct: number;
  cor: "verde" | "amarelo" | "vermelho";
};

export async function buscarSaude() {
  const [s] = await db()<Saude[]>`SELECT * FROM v_saude`;
  return s;
}

export type ItemResumo = { titulo: string; objetivo_nome: string; data?: string | null };

/** Dados do resumo: o que está sendo feito, em testes e o que terminou desde `desde`. */
export async function resumoRoadmap(desde: string) {
  const sql = db();
  const [saude, fazendo, validacao, concluidas, entregues, atencao] = await Promise.all([
    buscarSaude(),
    sql<{ objetivo_nome: string; pct: number; tarefas: number }[]>`
      SELECT o.nome AS objetivo_nome, o.pct, count(*)::integer AS tarefas
      FROM tarefas t JOIN v_objetivos o ON o.id = t.objetivo_id
      WHERE t.status = 'fazendo'
      GROUP BY o.id, o.nome, o.pct, o.prioridade
      ORDER BY o.prioridade, o.nome`,
    sql<ItemResumo[]>`
      SELECT t.titulo, o.nome AS objetivo_nome
      FROM tarefas t JOIN objetivos o ON o.id = t.objetivo_id
      WHERE t.status = 'em_validacao'
      ORDER BY o.nome, t.titulo`,
    sql<ItemResumo[]>`
      SELECT t.titulo, o.nome AS objetivo_nome, t.concluida_em AS data
      FROM tarefas t JOIN objetivos o ON o.id = t.objetivo_id
      WHERE t.status = 'concluida' AND t.concluida_em > ${desde}::date
      ORDER BY t.concluida_em DESC, o.nome`,
    sql<{ nome: string; entregue_em: string }[]>`
      SELECT nome, entregue_em FROM v_objetivos
      WHERE status = 'entregue' AND entregue_em > ${desde}::date
      ORDER BY entregue_em DESC`,
    // Pede atenção: passou do prazo, ou está abaixo do ritmo (e dá para medir).
    sql<{ nome: string; status: string }[]>`
      SELECT nome, status FROM v_objetivos
      WHERE status = 'atrasado' OR (status = 'em_risco' AND NOT falta_planejar)
      ORDER BY status = 'atrasado' DESC, prioridade, nome`,
  ]);
  return { desde, saude, fazendo, validacao, concluidas, entregues, atencao };
}
export type Resumo = Awaited<ReturnType<typeof resumoRoadmap>>;

// ---------- time de agentes ----------
// O painel é a tela do time: o Rafael envia, aprova e pede ajuste; o orquestrador (na VPS) lê a fila e
// registra o andamento pela API /api/agentes. Toda mudança de etapa vira um evento no histórico.

export type Evento = {
  id: number;
  tarefa_id: number;
  autor: string;
  tipo: string;
  texto: string;
  criado_em: string;
  anexos: AnexoInfo[];
};

// "tecnico": detalhes para os agentes; a tela mostra fechado, para o Rafael ler só o resumo simples.
// "producao": o Rafael testou na hmg e mandou para produção. "publicado": o PR de produção entrou.
const TIPOS_EVENTO = new Set(["comentario", "registro", "tecnico", "envio", "aprovacao", "ajuste", "retirada", "producao", "publicado"]);

export async function listarEventos(tarefaId: number) {
  return db()<Evento[]>`
    SELECT e.id, e.tarefa_id, e.autor, e.tipo, e.texto, e.criado_em::text,
      COALESCE((
        SELECT json_agg(json_build_object('id', a.id, 'evento_id', a.evento_id, 'nome', a.nome, 'tipo', a.tipo,
                                          'tamanho', a.tamanho, 'autor', a.autor, 'criado_em', a.criado_em::text,
                                          'url', '/api/agentes/anexos/' || a.id) ORDER BY a.id)
        FROM anexos a WHERE a.evento_id = e.id
      ), '[]'::json) AS anexos
    FROM tarefa_eventos e
    WHERE e.tarefa_id = ${tarefaId} ORDER BY e.criado_em, e.id`;
}

/**
 * Grava uma mensagem no histórico. Com anexos, o texto pode ficar vazio (só a imagem ou o PDF).
 * Os arquivos são conferidos antes de gravar qualquer coisa. Devolve o id do registro.
 */
export async function registrarEvento(
  tarefaId: number,
  autor: unknown,
  tipo: string,
  textoBruto: unknown,
  arquivos: ArquivoEnviado[] = [],
) {
  const a = texto(autor, 60);
  if (!a) throw new ErroValidacao("Informe o autor do registro");
  if (!TIPOS_EVENTO.has(tipo)) throw new ErroValidacao("Tipo de registro inválido");
  const prontos = await prepararAnexos(arquivos);
  const t = texto(textoBruto, 20000) ?? (prontos.length ? "" : null);
  if (t === null) throw new ErroValidacao("Escreva o texto ou anexe um arquivo");
  const [existe] = await db()`SELECT 1 FROM tarefas WHERE id = ${tarefaId}`;
  if (!existe) throw new ErroValidacao("Tarefa não encontrada");
  const [ev] = await db()<{ id: number }[]>`
    INSERT INTO tarefa_eventos (tarefa_id, autor, tipo, texto) VALUES (${tarefaId}, ${a}, ${tipo}, ${t}) RETURNING id`;
  await gravarAnexos(tarefaId, ev.id, a, prontos);
  return ev.id;
}

// Status do roadmap que acompanha cada etapa. Etapas sem entrada não mexem no status.
// 14/12 (Rafael): conta como Fazendo desde que o agente começa a spec (na fila ainda é A fazer).
// 15/12 (Rafael): o teste automático na homologação também é trabalho dos agentes, então conta como Fazendo.
// Parte (subtarefa) que espera outra entrar na homologação fica em A fazer e aparece em "Na fila" na tela Time.
const STATUS_DA_ETAPA: Partial<Record<EtapaAgente, StatusTarefa>> = {
  spec: "fazendo",
  aguardando_ok: "fazendo",
  aprovada: "fazendo",
  codando: "fazendo",
  em_revisao: "fazendo",
  ajuste: "fazendo",
  pronto_validar: "em_validacao",
  testando_hmg: "fazendo",
  em_homologacao: "em_validacao",
  na_atualizacao: "em_validacao",
  guardada: "em_validacao",
  para_producao: "em_validacao",
  pronto_producao: "em_validacao",
  conferir_producao: "em_validacao",
  bloqueado: "bloqueada",
};

async function tarefaComAgentes(id: number) {
  const t = await buscarTarefa(id);
  if (!t) throw new ErroValidacao("Tarefa não encontrada");
  return t;
}

async function mudarEtapa(t: Tarefa, etapa: EtapaAgente | null, extra: { agente?: string | null; link?: string | null } = {}) {
  const status = etapa ? STATUS_DA_ETAPA[etapa] : undefined;
  // Passa por atualizarTarefa para valer a mesma regra de prazo e de datas de início/conclusão.
  if (status && status !== t.status) await atualizarTarefa(t.id, { status });
  const v: Record<string, unknown> = { etapa_agente: etapa };
  // Saiu da espera do pacote (ou mudou de etapa): o aviso de "ficou fora do último pacote" não vale mais.
  if (etapa !== t.etapa_agente) Object.assign(v, { fora_motivo: null, fora_em: null });
  // Entrou em produção agora: o agente testador roda o roteiro no app de produção (ver proximoTesteProducao).
  if (etapa === "conferir_producao" && t.etapa_agente !== "conferir_producao") {
    Object.assign(v, { teste_producao: "esperando", teste_producao_em: db()`now()`, teste_producao_aviso: null });
  } else if (t.etapa_agente === "conferir_producao" && etapa !== "conferir_producao") {
    // Saiu de produção (desfeita, ajuste): teste em andamento ou aviso pendente não valem mais.
    Object.assign(v, { teste_producao: null, teste_producao_em: null, teste_producao_aviso: null });
  }
  if (extra.agente !== undefined) v.agente = extra.agente;
  if (extra.link !== undefined) v.link = extra.link;
  const sql = db();
  await sql`UPDATE tarefas SET ${sql(v)} WHERE id = ${t.id}`;
  // Entrou na homologação: as partes que esperavam por ela estão liberadas para os agentes e passam a contar como Fazendo.
  if (etapa && !ANTES_DA_HMG.includes(etapa)) await liberarPartes(t.id);
}

/** Partes já aprovadas que esperavam esta tarefa e ainda estão em A fazer passam para Fazendo. */
async function liberarPartes(id: number) {
  await db()`
    UPDATE tarefas SET status = 'fazendo', iniciada_em = COALESCE(iniciada_em, hoje())
    WHERE espera_tarefa_id = ${id} AND etapa_agente = 'aprovada' AND status = 'a_fazer'`;
}

/** A spec desta rodada foi aprovada? (aprovação depois do último envio) */
export async function specAprovada(id: number) {
  const [r] = await db()<{ ok: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM tarefa_eventos a
      WHERE a.tarefa_id = ${id} AND a.tipo = 'aprovacao'
        AND a.id > COALESCE((SELECT max(e.id) FROM tarefa_eventos e WHERE e.tarefa_id = ${id} AND e.tipo = 'envio'), 0)
    ) AS ok`;
  return r.ok;
}

/** Rafael manda a tarefa para o time. Precisa de descrição (com critérios de aceite) e prazo. */
export async function enviarParaAgentes(id: number, autor: string, obs?: unknown, arquivos: ArquivoEnviado[] = []) {
  const t = await tarefaComAgentes(id);
  if (t.etapa_agente) throw new ErroValidacao("A tarefa já está com os agentes");
  if (["concluida", "cancelada"].includes(t.status)) throw new ErroValidacao("Tarefa concluída ou cancelada não vai para os agentes");
  if (!t.descricao) throw new ErroValidacao("Escreva a descrição e os critérios de aceite antes de enviar para os agentes");
  if (!t.prazo) throw new ErroValidacao("Defina o prazo antes de enviar para os agentes");
  const prontos = await prepararAnexos(arquivos);
  await mudarEtapa(t, "na_fila", { agente: null });
  const ev = await registrarEvento(id, autor, "envio", texto(obs, 5000) ?? "Enviada para os agentes");
  await gravarAnexos(id, ev, autor, prontos);
}

/** Rafael aprova a spec; o orquestrador começa a programar na próxima volta. */
export async function aprovarSpec(id: number, autor: string, obs?: unknown, arquivos: ArquivoEnviado[] = []) {
  const t = await tarefaComAgentes(id);
  if (t.etapa_agente !== "aguardando_ok") throw new ErroValidacao("Não há spec esperando aprovação nesta tarefa");
  const prontos = await prepararAnexos(arquivos);
  await mudarEtapa(t, "aprovada");
  const ev = await registrarEvento(id, autor, "aprovacao", texto(obs, 5000) ?? "Spec aprovada");
  await gravarAnexos(id, ev, autor, prontos);
}

/** Rafael pede ajuste (na spec, no PR ou respondendo a uma dúvida). O texto é obrigatório. */
export async function pedirAjuste(id: number, autor: string, pedido: unknown, arquivos: ArquivoEnviado[] = []) {
  const t = await tarefaComAgentes(id);
  if (!t.etapa_agente || ETAPAS_AGENTE[t.etapa_agente].vez !== "rafael") {
    throw new ErroValidacao("A tarefa não está esperando você");
  }
  const txt = texto(pedido, 20000);
  if (!txt) throw new ErroValidacao("Escreva o que precisa ser ajustado");
  const prontos = await prepararAnexos(arquivos);
  // No caminho para produção (PR de produção ou travada montando ele), a resposta volta para o agente de produção.
  // Pedir ajuste depois de testar na homologação é mudança de código: volta para a programação.
  const voltaParaProducao = t.etapa_agente === "pronto_producao" || (t.etapa_agente === "bloqueado" && (await caminhoDeProducao(id)));
  await mudarEtapa(t, voltaParaProducao ? "para_producao" : "ajuste");
  const ev = await registrarEvento(id, autor, "ajuste", txt);
  await gravarAnexos(id, ev, autor, prontos);
}

/** Tira a tarefa do time. O status do roadmap fica como está. */
export async function tirarDosAgentes(id: number, autor: string) {
  const t = await tarefaComAgentes(id);
  if (!t.etapa_agente) throw new ErroValidacao("A tarefa não está com os agentes");
  await soltarDaAtualizacao(t);
  await mudarEtapa(t, null, { agente: null });
  await db()`UPDATE agentes SET tarefa_id = NULL WHERE tarefa_id = ${id}`;
  await registrarEvento(id, autor, "retirada", "Tirada dos agentes");
}

/** A tarefa está no caminho para produção? (o Rafael mandou para produção e não pediu ajuste nem reenviou depois) */
async function caminhoDeProducao(id: number) {
  const [r] = await db()<{ ok: boolean }[]>`
    SELECT COALESCE(
      (SELECT max(id) FROM tarefa_eventos WHERE tarefa_id = ${id} AND tipo = 'producao') >
      COALESCE((SELECT max(id) FROM tarefa_eventos WHERE tarefa_id = ${id} AND tipo IN ('ajuste', 'envio', 'retirada')), 0),
      false) AS ok`;
  return r.ok;
}

const PR_GITHUB = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;

/**
 * Pode ir para produção? Tarefa na homologação (ou com o PR esperando o merge na hmg: o Rafael pode ter
 * feito o merge e testado antes de o orquestrador perceber) ou fora do time com link de PR
 * (concluída antes deste passo existir, ou PR herdado), para levar o que ficou só na hmg.
 */
function conferirProntaParaProducao(t: Tarefa, aceitas: EtapaAgente[]) {
  if (t.status === "cancelada") throw new ErroValidacao("Tarefa cancelada não vai para produção");
  if (t.etapa_agente && !aceitas.includes(t.etapa_agente)) {
    throw new ErroValidacao("A tarefa ainda não está pronta na homologação");
  }
  if (!t.etapa_agente && !PR_GITHUB.test(t.link ?? "")) {
    throw new ErroValidacao("A tarefa precisa do link do PR da homologação para ir para produção");
  }
}

/**
 * Caminho normal (06/12): Rafael testou na homologação e aprovou. A tarefa espera a próxima atualização em lote
 * (terça ou sexta, 22h), quando sobe junto com as outras aprovadas.
 */
export async function mandarParaAtualizacao(id: number, autor: string, obs?: unknown, arquivos: ArquivoEnviado[] = []) {
  const t = await tarefaComAgentes(id);
  conferirProntaParaProducao(t, ["em_homologacao", "pronto_validar", "testando_hmg", "guardada"]);
  const prontos = await prepararAnexos(arquivos);
  await mudarEtapa(t, "na_atualizacao", { agente: null });
  const frase = texto(obs, 5000) ?? "Testado na homologação. Vai na próxima atualização";
  const ev = await registrarEvento(id, autor, "producao", t.link ? `${frase}\n\nPR da homologação: ${t.link}` : frase);
  await gravarAnexos(id, ev, autor, prontos);
}

/**
 * Urgente: sobe agora, fora do lote. Um agente monta o PR para a `dev` só com esta mudança e o Rafael faz o merge.
 * Também tira da próxima atualização uma tarefa que estava esperando por ela.
 */
export async function mandarParaProducao(id: number, autor: string, obs?: unknown, arquivos: ArquivoEnviado[] = []) {
  const t = await tarefaComAgentes(id);
  conferirProntaParaProducao(t, ["em_homologacao", "pronto_validar", "testando_hmg", "na_atualizacao", "guardada"]);
  const prontos = await prepararAnexos(arquivos);
  await soltarDaAtualizacao(t);
  // Concluída antes da hora (só estava na hmg) volta a "Em validação" até o PR de produção entrar.
  await mudarEtapa(t, "para_producao", { agente: null });
  // O link do PR da hmg fica no histórico: o campo link passa a ser o do PR de produção.
  const frase = texto(obs, 5000) ?? "Testado na homologação. Urgente: mandar para produção agora";
  const linkHmg = t.etapa_agente === "na_atualizacao" ? null : t.link;
  const ev = await registrarEvento(id, autor, "producao", linkHmg ? `${frase}\n\nPR da homologação: ${linkHmg}` : frase);
  await gravarAnexos(id, ev, autor, prontos);
}

export type SituacaoPr = { situacao?: unknown; base?: unknown; link?: unknown; testar?: unknown };

/**
 * O orquestrador acompanha os PRs que esperam o merge do Rafael e avisa o que aconteceu:
 * - PR da hmg com merge → "Na homologação: testar" ou, com `testar: true` (orquestrador com o teste automático
 *   ligado), "Teste automático na homologação": um agente roda o roteiro na hmg antes de o Rafael conferir;
 * - PR da dev (produção) com merge → tarefa concluída e publicada;
 * - PR fechado sem merge → volta um passo, com o motivo no histórico.
 */
export async function situacaoDoPr(id: number, d: SituacaoPr) {
  const t = await tarefaComAgentes(id);
  const situacao = String(d.situacao ?? "");
  if (!["mergeado", "fechado"].includes(situacao)) throw new ErroValidacao("Situação do PR inválida");
  const base = String(d.base ?? "");
  const prLink = link(d.link) ?? t.link;
  if (t.etapa_agente === "pronto_validar") {
    if (base !== "hmg") throw new ErroValidacao("O PR desta etapa precisa ir para a hmg");
    if (situacao === "mergeado" && d.testar === true) {
      await mudarEtapa(t, "testando_hmg");
      await registrarEvento(id, "orquestrador", "registro",
        `A mudança entrou na homologação (${prLink}).\n\nUm agente vai testar lá sozinho, seguindo o roteiro, e anexar os prints aqui. Você não precisa fazer nada agora. Se quiser, já pode testar e aprovar sem esperar.`);
    } else if (situacao === "mergeado") {
      await mudarEtapa(t, "em_homologacao");
      await registrarEvento(id, "orquestrador", "registro",
        `A mudança entrou na homologação (${prLink}).\n\nTeste lá. Se estiver certo, use **Aprovado, enviar para produção** no fim do histórico: um agente abre o PR para produção só com esta mudança. Se algo estiver errado, peça ajuste.`);
    } else {
      await mudarEtapa(t, "bloqueado");
      await registrarEvento(id, "orquestrador", "registro",
        `O PR da homologação foi fechado sem merge (${prLink}).\n\nResponda dizendo o que fazer, ou use Tirar dos agentes.`);
    }
    return;
  }
  if (t.etapa_agente === "pronto_producao") {
    if (base !== "dev") throw new ErroValidacao("O PR desta etapa precisa ir para a dev");
    if (situacao === "mergeado") {
      await mudarEtapa(t, "conferir_producao");
      await registrarEvento(id, "orquestrador", "registro",
        `A mudança entrou em produção (${prLink}). A publicação leva alguns minutos.\n\nConfira no ady de verdade. Se estiver tudo certo, use **Confirmar e concluir** no fim do histórico. Se algo deu errado, peça ajuste.`);
    } else {
      await mudarEtapa(t, "em_homologacao");
      await registrarEvento(id, "orquestrador", "registro",
        `O PR de produção foi fechado sem merge (${prLink}). A mudança continua só na homologação.\n\nQuando quiser, use **Aprovado, enviar para produção** de novo.`);
    }
    return;
  }
  throw new ErroValidacao("A tarefa não está esperando merge");
}

/** Rafael conferiu no app de produção e está tudo certo: a tarefa fica Concluída e vai para "Em produção". */
export async function confirmarProducao(id: number, autor: string, obs?: unknown, arquivos: ArquivoEnviado[] = []) {
  const t = await tarefaComAgentes(id);
  if (t.etapa_agente !== "conferir_producao") throw new ErroValidacao("A tarefa ainda não entrou em produção");
  const prontos = await prepararAnexos(arquivos);
  await atualizarTarefa(id, { status: "concluida" });
  const ev = await registrarEvento(id, autor, "publicado", texto(obs, 5000) ?? "Conferido em produção. Tudo certo");
  await gravarAnexos(id, ev, autor, prontos);
}

// ---------- atualização em lote ----------
// 06/12 (Rafael): em vez de um PR de produção por tarefa, as aprovadas na homologação sobem juntas
// (terça e sexta, 22h; ver AGENDA_ATUALIZACAO). Cada subida republica o app, então menos subidas = menos quedas.
// O painel decide o que fazer e quando; o orquestrador pergunta a cada volta (GET /api/agentes/atualizacao),
// executa no GitHub e devolve o resultado (PATCH /api/agentes/atualizacoes/:id).

export type StatusAtualizacao =
  | "montar"
  | "montando"
  | "pronta"
  | "aprovada"
  | "publicada"
  | "travada"
  | "cancelada"
  | "desfazer"
  | "desfeita";

export type Atualizacao = {
  id: number;
  status: StatusAtualizacao;
  link: string | null;
  link_desfazer: string | null;
  resumo: string | null;
  tecnico: string | null;
  erro: string | null;
  janela: string | null;
  aprovada_por: string | null;
  aprovada_em: string | null;
  publicada_em: string | null;
  criada_em: string;
  atualizada_em: string;
};

export type TarefaDaAtualizacao = {
  id: number;
  titulo: string;
  etapa_agente: EtapaAgente | null;
  link: string | null;
  status: StatusTarefa;
  teste_producao: TesteProducao | null;
  fora_motivo: string | null;
  fora_em: string | null;
};

const ABERTAS: StatusAtualizacao[] = ["montar", "montando", "pronta", "aprovada", "travada"];
// Um agente montando há mais tempo que isso morreu no meio (VPS reiniciou): monta de novo.
const MONTAGEM_MAX_MIN = 180;
// Dá para desfazer uma atualização publicada nestes dias.
const DESFAZER_DIAS = 14;

const camposAtualizacao = () => db()`id, status, link, link_desfazer, resumo, tecnico, erro, janela::text, aprovada_por,
  aprovada_em::text, publicada_em::text, criada_em::text, atualizada_em::text`;

async function buscarAtualizacao(id: number) {
  const [a] = await db()<Atualizacao[]>`SELECT ${camposAtualizacao()} FROM atualizacoes WHERE id = ${id}`;
  if (!a) throw new ErroValidacao("Atualização não encontrada");
  return a;
}

async function atualizacaoAberta() {
  const sql = db();
  const [a] = await sql<Atualizacao[]>`SELECT ${camposAtualizacao()} FROM atualizacoes WHERE status IN ${sql(ABERTAS)}`;
  return a ?? null;
}

async function mudarAtualizacao(id: number, v: Partial<Record<keyof Atualizacao, unknown>>) {
  const sql = db();
  await sql`UPDATE atualizacoes SET ${sql({ ...v, atualizada_em: sql`now()` } as Record<string, unknown>)} WHERE id = ${id}`;
}

async function tarefasDaAtualizacao(id: number) {
  return db()<TarefaDaAtualizacao[]>`
    SELECT id, titulo, etapa_agente, link, status, teste_producao, fora_motivo, fora_em FROM tarefas WHERE atualizacao_id = ${id} ORDER BY id`;
}

/** Tarefas aprovadas que ainda não entraram em nenhum pacote (inclui as que ficaram fora do último). */
async function tarefasEsperando() {
  return db()<TarefaDaAtualizacao[]>`
    SELECT id, titulo, etapa_agente, link, status, teste_producao, fora_motivo, fora_em FROM tarefas
    WHERE etapa_agente = 'na_atualizacao' AND atualizacao_id IS NULL ORDER BY id`;
}

/**
 * 15/12 (Rafael): tarefa que ficou fora de um pacote (depende de outra mudança, conflito) continua aprovada,
 * esperando. Ela tenta de novo junto com a próxima tarefa aprovada que chegar (que pode ser justamente a que faltava)
 * ou sozinha no próximo dia de atualização. No mesmo dia, sozinha, não remonta o pacote (senão ficaria em círculo).
 */
function foraHoje(t: TarefaDaAtualizacao, agora: Date) {
  return !!t.fora_em && agoraSP(new Date(t.fora_em)).data >= agoraSP(agora).data;
}

/**
 * Tira a tarefa do pacote em que ela estava. Se o PR do pacote já existia, ele precisa ser montado de novo
 * sem ela (e a aprovação do Rafael cai, porque o conteúdo mudou). Pacote que fica vazio é cancelado.
 */
async function soltarDaAtualizacao(t: Tarefa) {
  if (!t.atualizacao_id) return;
  const a = await buscarAtualizacao(t.atualizacao_id);
  if (a.status === "montando") throw new ErroValidacao("Um agente está montando a atualização agora. Espere ele terminar e tente de novo");
  await db()`UPDATE tarefas SET atualizacao_id = NULL WHERE id = ${t.id}`;
  if (!ABERTAS.includes(a.status)) return;
  const restantes = await tarefasDaAtualizacao(a.id);
  if (!restantes.length) {
    await mudarAtualizacao(a.id, { status: "cancelada" });
  } else if (a.status !== "montar") {
    await mudarAtualizacao(a.id, { status: "montar", janela: null, aprovada_por: null, aprovada_em: null, erro: null });
  }
}

/** Junta as tarefas que esperam num pacote (o aberto ou um novo), para um agente montar. Devolve o id ou null. */
async function juntarNoPacote(agora = new Date(), forcar = false): Promise<number | null> {
  const esperando = await tarefasEsperando();
  if (!esperando.length) return null;
  if (!forcar && esperando.every((t) => foraHoje(t, agora))) return null;
  let a = await atualizacaoAberta();
  // Já aprovada (ou um agente montando agora): as novas esperam a próxima, para não mexer no que o Rafael aprovou.
  if (a && (a.status === "aprovada" || a.status === "montando")) return null;
  // 15/12: pacote pronto hoje não é desmontado a cada nova aprovação (antes, cada uma remontava tudo e o pacote
  // não ficava pronto nunca). As novas esperam o próximo; o Rafael junta na hora com "Juntar ao pacote acima".
  // Pacote pronto de outro dia (não aprovado) recebe as novas no meio-dia do dia de atualização, como antes.
  if (a && a.status === "pronta" && !forcar && agoraSP(new Date(a.atualizada_em)).data === agoraSP(agora).data) return null;
  const sql = db();
  if (!a) {
    const [nova] = await sql<{ id: number }[]>`INSERT INTO atualizacoes (status) VALUES ('montar') RETURNING id`;
    a = await buscarAtualizacao(nova.id);
  } else if (a.status !== "montar") {
    await mudarAtualizacao(a.id, { status: "montar", janela: null, aprovada_por: null, aprovada_em: null, erro: null });
  }
  await sql`UPDATE tarefas SET atualizacao_id = ${a.id}, fora_motivo = NULL, fora_em = NULL WHERE id IN ${sql(esperando.map((t) => t.id))}`;
  return a.id;
}

export type AcaoAtualizacao =
  | { acao: null }
  | { acao: "montar"; atualizacao: Atualizacao; tarefas: TarefaFila[] }
  | { acao: "publicar" | "desfazer"; atualizacao: Atualizacao; tarefas: TarefaDaAtualizacao[] };

/**
 * O que o orquestrador deve fazer agora com a atualização em lote (uma coisa por volta):
 * desfazer (o Rafael pediu) > publicar (aprovada e chegou o horário) > montar o PR do pacote.
 * No dia e na hora de montar, junta sozinho as tarefas aprovadas que estão esperando.
 */
export async function acaoDaAtualizacao(agora = new Date(), agenda: AgendaAtualizacao = AGENDA_ATUALIZACAO): Promise<AcaoAtualizacao> {
  const sql = db();
  const [desfazer] = await sql<Atualizacao[]>`
    SELECT ${camposAtualizacao()} FROM atualizacoes WHERE status = 'desfazer' ORDER BY id LIMIT 1`;
  if (desfazer) return { acao: "desfazer", atualizacao: desfazer, tarefas: await tarefasDaAtualizacao(desfazer.id) };
  let a = await atualizacaoAberta();
  if (a?.status === "aprovada" && a.janela && new Date(a.janela).getTime() <= agora.getTime()) {
    return { acao: "publicar", atualizacao: a, tarefas: await tarefasDaAtualizacao(a.id) };
  }
  if (horaDeMontar(agora, agenda) && (await juntarNoPacote(agora))) a = await atualizacaoAberta();
  // Pelo relógio real (não pelo `agora`, que nos testes é simulado): montando há horas = o agente morreu no meio.
  const parada = a?.status === "montando" && Date.now() - new Date(a.atualizada_em).getTime() > MONTAGEM_MAX_MIN * 60_000;
  if (a && (a.status === "montar" || parada)) {
    const ts = await tarefasDaAtualizacao(a.id);
    const tarefas = await Promise.all(
      ts.map(async (x) => ({ ...(await tarefaComAgentes(x.id)), eventos: await listarEventos(x.id), anexos: [] as AnexoInfo[] })),
    );
    return { acao: "montar", atualizacao: a, tarefas };
  }
  return { acao: null };
}

export type ResultadoAtualizacao = {
  status?: unknown;
  link?: unknown;
  resumo?: unknown;
  tecnico?: unknown;
  erro?: unknown;
  fora?: unknown;
};

// Que resultado o orquestrador pode gravar a partir de cada status.
const PASSOS_DO_ORQUESTRADOR: Record<string, StatusAtualizacao[]> = {
  montando: ["montar", "montando"],
  pronta: ["montando"],
  travada: ["montando", "aprovada"],
  publicada: ["aprovada"],
  desfeita: ["desfazer"],
  // Não deu para desfazer: volta a publicada, com o motivo em erro.
  falhou_desfazer: ["desfazer"],
};

/** O orquestrador devolve o resultado do que fez (montar, publicar ou desfazer). */
export async function resultadoDaAtualizacao(id: number, d: ResultadoAtualizacao) {
  const a = await buscarAtualizacao(id);
  const novo = String(d.status ?? "");
  const de = PASSOS_DO_ORQUESTRADOR[novo];
  if (!de) throw new ErroValidacao("Status da atualização inválido");
  if (!de.includes(a.status)) throw new ErroValidacao(`A atualização está "${a.status}" e não pode ir para "${novo}"`);
  const tarefas = await tarefasDaAtualizacao(id);
  const sql = db();

  if (novo === "montando") {
    await mudarAtualizacao(id, { status: "montando", erro: null });
    return;
  }

  if (novo === "pronta") {
    const prLink = link(d.link);
    // Tarefas que não couberam (dependem de outra mudança, conflito, teste quebrado) continuam aprovadas, esperando
    // o próximo pacote (15/12). Só voltam para o Rafael quando o agente pede (`voltar`: não há o que subir).
    const fora = Array.isArray(d.fora) ? d.fora : [];
    const idsFora = new Set<number>(fora.map((f) => Number((f as { id?: unknown })?.id)));
    for (const tid of idsFora) {
      if (!tarefas.some((t) => t.id === tid)) throw new ErroValidacao(`A tarefa ${tid} não está nesta atualização`);
    }
    // Sem PR só quando nenhuma tarefa coube (o pacote é cancelado).
    if (tarefas.some((t) => !idsFora.has(t.id)) && (!prLink || !PR_GITHUB.test(prLink))) {
      throw new ErroValidacao("Informe o link do PR da atualização");
    }
    for (const f of fora) {
      const tid = Number((f as { id?: unknown })?.id);
      const t = await tarefaComAgentes(tid);
      const motivo = texto((f as { motivo?: unknown }).motivo, 5000) ?? "Não deu para juntar com as outras.";
      if ((f as { voltar?: unknown }).voltar === true) {
        await sql`UPDATE tarefas SET atualizacao_id = NULL WHERE id = ${tid}`;
        await mudarEtapa(t, "em_homologacao");
        await registrarEvento(tid, "orquestrador", "registro",
          `Esta tarefa ficou fora da atualização.\n\n${motivo}\n\nEla voltou para a homologação. Quando resolver, use **Aprovado** de novo, ou **Urgente: enviar agora**.`);
        continue;
      }
      await sql`UPDATE tarefas SET atualizacao_id = NULL, fora_motivo = ${motivo}, fora_em = now() WHERE id = ${tid}`;
      await registrarEvento(tid, "orquestrador", "registro",
        `Esta tarefa ficou fora deste pacote.\n\n${motivo}\n\nSua aprovação continua valendo: ela segue em **Próxima atualização** e tenta de novo sozinha no próximo pacote (junto com a próxima tarefa aprovada, ou no próximo dia de atualização). Você não precisa fazer nada. Se quiser que ela volte para a homologação, use **Tirar da próxima atualização**.`);
    }
    const dentro = tarefas.filter((t) => !idsFora.has(t.id));
    if (!dentro.length) {
      await mudarAtualizacao(id, { status: "cancelada", link: prLink, resumo: texto(d.resumo, 20000), tecnico: texto(d.tecnico, 20000) });
      return;
    }
    await mudarAtualizacao(id, { status: "pronta", link: prLink, resumo: texto(d.resumo, 20000), tecnico: texto(d.tecnico, 20000), erro: null });
    for (const t of dentro) {
      await registrarEvento(t.id, "orquestrador", "registro",
        `Entrou no pacote da próxima atualização (${prLink}). Aprove o pacote na tela Time para ele subir no horário.`);
    }
    return;
  }

  if (novo === "travada") {
    const erro = texto(d.erro, 5000);
    if (!erro) throw new ErroValidacao("Explique por que a atualização parou");
    // 15/12: o PR pode já existir (montou, mas os testes na VPS falharam): guarda o link e o resumo para o Rafael ver.
    const prLink = link(d.link);
    await mudarAtualizacao(id, {
      status: "travada",
      erro,
      tecnico: texto(d.tecnico, 20000) ?? a.tecnico,
      ...(prLink && PR_GITHUB.test(prLink) ? { link: prLink } : {}),
      ...(texto(d.resumo, 20000) ? { resumo: texto(d.resumo, 20000) } : {}),
    });
    return;
  }

  if (novo === "publicada") {
    await mudarAtualizacao(id, { status: "publicada", publicada_em: sql`now()`, erro: null });
    for (const x of tarefas) {
      const t = await tarefaComAgentes(x.id);
      if (t.etapa_agente !== "na_atualizacao") continue;
      await mudarEtapa(t, "conferir_producao");
      await registrarEvento(t.id, "orquestrador", "registro",
        `A atualização subiu para produção (${a.link}). A publicação leva alguns minutos.\n\nConfira no ady de verdade. Se estiver tudo certo, confirme aqui ou na lista da tela Time. Se algo deu errado, peça ajuste.`);
    }
    return;
  }

  if (novo === "desfeita") {
    const prLink = link(d.link);
    if (!prLink) throw new ErroValidacao("Informe o link do PR que desfez a atualização");
    await mudarAtualizacao(id, { status: "desfeita", link_desfazer: prLink, erro: null });
    for (const x of tarefas) {
      const t = await tarefaComAgentes(x.id);
      // Tarefa que já saiu do fluxo por outro caminho (ex.: tirada dos agentes) fica como está.
      if (t.etapa_agente && t.etapa_agente !== "conferir_producao") continue;
      if (!t.etapa_agente && t.status !== "concluida") continue;
      await sql`UPDATE tarefas SET atualizacao_id = NULL WHERE id = ${t.id}`;
      await mudarEtapa(t, "em_homologacao");
      await registrarEvento(t.id, "orquestrador", "registro",
        `A atualização foi desfeita (${prLink}): esta mudança saiu da produção e continua só na homologação.\n\nPeça ajuste, ou aprove de novo quando estiver certo.`);
    }
    return;
  }

  // falhou_desfazer
  await mudarAtualizacao(id, { status: "publicada", erro: texto(d.erro, 5000) ?? "Não consegui desfazer a atualização" });
}

// ----- ações do Rafael -----

/** Monta o pacote agora, sem esperar o dia (sobe no próximo horário depois da aprovação). Também tenta de novo um pacote que parou. */
export async function montarAtualizacaoAgora() {
  const a = await atualizacaoAberta();
  if (a?.status === "travada" && !(await tarefasEsperando()).length) {
    await mudarAtualizacao(a.id, { status: "montar", janela: null, aprovada_por: null, aprovada_em: null, erro: null });
    return;
  }
  if (!(await juntarNoPacote(new Date(), true))) {
    if (a?.status === "aprovada") throw new ErroValidacao("A atualização já está aprovada. As novas tarefas vão na próxima");
    if (a?.status === "montando") throw new ErroValidacao("Um agente já está montando a atualização");
    if (a?.status === "montar") return;
    throw new ErroValidacao("Nenhuma tarefa aprovada esperando a atualização");
  }
}

/**
 * Rafael aprova o pacote: o orquestrador faz o merge no próximo horário (terça ou sexta, 22h), se os testes passarem.
 * `agoraMesmo` (15/12, exceção pedida pelo Rafael): sobe assim que os testes passarem, em qualquer dia e hora.
 */
export async function aprovarAtualizacao(
  id: number,
  autor: string,
  agora = new Date(),
  agenda: AgendaAtualizacao = AGENDA_ATUALIZACAO,
  agoraMesmo = false,
) {
  const a = await buscarAtualizacao(id);
  if (a.status !== "pronta") throw new ErroValidacao("A atualização não está esperando aprovação");
  const janela = agoraMesmo ? agora : proximaJanela(agora, agenda);
  await mudarAtualizacao(id, { status: "aprovada", aprovada_por: texto(autor, 60), aprovada_em: db()`now()`, janela });
}

/** Rafael desiste da aprovação antes do horário: o pacote volta a esperar. */
export async function cancelarAprovacaoAtualizacao(id: number) {
  const a = await buscarAtualizacao(id);
  if (a.status !== "aprovada") throw new ErroValidacao("A atualização não está aprovada");
  await mudarAtualizacao(id, { status: "pronta", janela: null, aprovada_por: null, aprovada_em: null });
}

/**
 * 15/12 (Rafael): guarda uma tarefa que já está na homologação até o objetivo dela (o grupo) ficar pronto.
 * Ela sai da vez do Rafael e de qualquer atualização, e fica num bloco separado na tela Time.
 */
export async function guardarTarefa(id: number, autor: string) {
  const t = await tarefaComAgentes(id);
  if (!t.etapa_agente || !["em_homologacao", "testando_hmg", "na_atualizacao"].includes(t.etapa_agente)) {
    throw new ErroValidacao("Só dá para guardar tarefa que já está na homologação");
  }
  await soltarDaAtualizacao(t);
  await mudarEtapa(t, "guardada", { agente: null });
  await registrarEvento(id, autor, "registro",
    "Guardada até o grupo ficar pronto. Não entra em nenhuma atualização. Quando todas as tarefas do objetivo estiverem na homologação, use **Voltar para testar** ou **Aprovado**.");
}

/** Tira a tarefa da guarda: ela volta para "Testar na homologação". */
export async function tirarDaGuarda(id: number, autor: string) {
  const t = await tarefaComAgentes(id);
  if (t.etapa_agente !== "guardada") throw new ErroValidacao("A tarefa não está guardada");
  await mudarEtapa(t, "em_homologacao");
  await registrarEvento(id, autor, "registro", "Saiu da guarda. Voltou para Testar na homologação.");
}

export type GrupoGuardado = {
  objetivo_id: number;
  objetivo_nome: string;
  guardadas: { id: number; titulo: string }[];
  /** Tarefas do mesmo objetivo que ainda não chegaram à homologação. */
  faltam: { id: number; titulo: string }[];
};

/** Tela Time: tarefas guardadas, por objetivo, com o que ainda falta do grupo chegar à homologação. */
export async function painelGuardadas(): Promise<GrupoGuardado[]> {
  const sql = db();
  const guardadas = await sql<{ id: number; titulo: string; objetivo_id: number; objetivo_nome: string }[]>`
    SELECT t.id, t.titulo, t.objetivo_id, o.nome AS objetivo_nome
    FROM tarefas t JOIN objetivos o ON o.id = t.objetivo_id
    WHERE t.etapa_agente = 'guardada' ORDER BY o.nome, t.id`;
  if (!guardadas.length) return [];
  const objetivos = [...new Set(guardadas.map((g) => g.objetivo_id))];
  const faltam = await sql<{ id: number; titulo: string; objetivo_id: number }[]>`
    SELECT id, titulo, objetivo_id FROM tarefas
    WHERE objetivo_id IN ${sql(objetivos)} AND status NOT IN ('concluida', 'cancelada')
      AND (etapa_agente IS NULL OR etapa_agente IN ${sql(ANTES_DA_HMG)})
    ORDER BY id`;
  return objetivos.map((oid) => {
    const gs = guardadas.filter((g) => g.objetivo_id === oid);
    return {
      objetivo_id: oid,
      objetivo_nome: gs[0].objetivo_nome,
      guardadas: gs.map(({ id, titulo }) => ({ id, titulo })),
      faltam: faltam.filter((f) => f.objetivo_id === oid).map(({ id, titulo }) => ({ id, titulo })),
    };
  });
}

/** Tira uma tarefa da próxima atualização: ela volta para a homologação. Se o pacote já estava montado, ele é montado de novo sem ela. */
export async function tirarDaAtualizacao(id: number, autor: string) {
  const t = await tarefaComAgentes(id);
  if (t.etapa_agente !== "na_atualizacao") throw new ErroValidacao("A tarefa não está esperando a atualização");
  await soltarDaAtualizacao(t);
  await mudarEtapa(t, "em_homologacao");
  await registrarEvento(id, autor, "registro", "Tirada da próxima atualização. Voltou para a homologação.");
}

/** Rafael pede para desfazer uma atualização publicada: o orquestrador abre e faz o merge do PR que volta a produção ao estado anterior. */
export async function desfazerAtualizacao(id: number) {
  const a = await buscarAtualizacao(id);
  if (a.status !== "publicada") throw new ErroValidacao("Só dá para desfazer uma atualização publicada");
  if (a.tecnico === PUBLICADA_POR_FORA) {
    throw new ErroValidacao("Esta atualização subiu por fora do painel (a homologação inteira). Desfazer pelo painel não é possível");
  }
  if (!a.publicada_em || Date.now() - new Date(a.publicada_em).getTime() > DESFAZER_DIAS * 86400_000) {
    throw new ErroValidacao(`Só dá para desfazer pelo painel nos primeiros ${DESFAZER_DIAS} dias`);
  }
  await mudarAtualizacao(id, { status: "desfazer", erro: null });
}

/** Marca da atualização que subiu por um PR feito à mão (não dá para desfazer pelo painel). */
export const PUBLICADA_POR_FORA = "publicada_por_fora";

/**
 * 19/12 (Rafael): a homologação inteira subiu para produção por um PR feito à mão (fora do orquestrador).
 * Dá o pacote aberto (ou um novo) como publicado com o link desse PR. Todas as tarefas que esperavam
 * produção (aprovadas na próxima atualização e guardadas até o grupo ficar pronto) entram nele e vão para
 * "Conferir em produção". O orquestrador não faz nada com um pacote publicado. Desfazer pelo painel fica
 * bloqueado: seria reverter a homologação inteira.
 */
export async function publicadaPorFora(prLink: unknown, autor: string) {
  const l = link(prLink);
  if (!l || !PR_GITHUB.test(l)) throw new ErroValidacao("Informe o link do PR que subiu para produção");
  const sql = db();
  let a = await atualizacaoAberta();
  if (a?.status === "montando") throw new ErroValidacao("Um agente está montando a atualização agora. Espere ele terminar e tente de novo");
  if (!a) {
    const [nova] = await sql<{ id: number }[]>`INSERT INTO atualizacoes (status) VALUES ('montar') RETURNING id`;
    a = await buscarAtualizacao(nova.id);
  }
  const tarefas = await sql<{ id: number }[]>`
    SELECT id FROM tarefas WHERE etapa_agente IN ('na_atualizacao', 'guardada') ORDER BY id`;
  await mudarAtualizacao(a.id, {
    status: "publicada",
    link: l,
    publicada_em: sql`now()`,
    erro: null,
    tecnico: PUBLICADA_POR_FORA,
    resumo: `Subiu por fora do painel: ${autor} fez o merge do PR à mão (${l}).`,
  });
  // Tarefa que estava no pacote mas já saiu do fluxo por outro caminho fica fora da lista.
  await sql`UPDATE tarefas SET atualizacao_id = NULL
    WHERE atualizacao_id = ${a.id} AND (etapa_agente IS NULL OR etapa_agente NOT IN ('na_atualizacao', 'guardada'))`;
  for (const x of tarefas) {
    const t = await tarefaComAgentes(x.id);
    await sql`UPDATE tarefas SET atualizacao_id = ${a.id}, fora_motivo = NULL, fora_em = NULL WHERE id = ${t.id}`;
    await mudarEtapa(t, "conferir_producao", { agente: null });
    await registrarEvento(t.id, autor, "registro",
      `Subiu para produção junto com a homologação inteira (${l}).\n\nConfira no ady de verdade. Se estiver tudo certo, confirme aqui ou na lista da tela Time. Se algo deu errado, peça ajuste.`);
  }
  return { id: a.id, tarefas: tarefas.length };
}

/** Confere em produção várias tarefas de uma vez (lista da tela Time). */
export async function confirmarVariasProducao(ids: number[], autor: string) {
  if (!ids.length) throw new ErroValidacao("Marque as tarefas que você conferiu");
  for (const id of ids) await confirmarProducao(id, autor);
}

export type PainelAtualizacao = {
  aberta: (Atualizacao & { tarefas: TarefaDaAtualizacao[] }) | null;
  esperando: TarefaDaAtualizacao[];
  recentes: (Atualizacao & { tarefas: TarefaDaAtualizacao[] })[];
  proxima: string;
};

/** Para a tela Time: o pacote aberto, as tarefas esperando o próximo e as últimas publicadas. */
export async function painelDaAtualizacao(agora = new Date()): Promise<PainelAtualizacao> {
  const sql = db();
  const aberta = await atualizacaoAberta();
  const recentes = await sql<Atualizacao[]>`
    SELECT ${camposAtualizacao()} FROM atualizacoes
    WHERE status IN ('publicada', 'desfazer', 'desfeita') AND COALESCE(publicada_em, atualizada_em) >= now() - make_interval(days => ${DESFAZER_DIAS})
    ORDER BY id DESC LIMIT 3`;
  const comTarefas = async (a: Atualizacao) => ({ ...a, tarefas: await tarefasDaAtualizacao(a.id) });
  return {
    aberta: aberta ? await comTarefas(aberta) : null,
    esperando: await tarefasEsperando(),
    recentes: await Promise.all(recentes.map(comTarefas)),
    proxima: (aberta?.janela ? new Date(aberta.janela) : proximaJanela(agora)).toISOString(),
  };
}

/** PRs que o orquestrador acompanha: tarefas esperando o merge do Rafael na hmg ou na dev. */
export async function prsParaAcompanhar() {
  return db()<{ id: number; titulo: string; etapa_agente: EtapaAgente; link: string }[]>`
    SELECT id, titulo, etapa_agente, link FROM tarefas
    WHERE etapa_agente IN ('pronto_validar', 'pronto_producao') AND link IS NOT NULL
    ORDER BY id`;
}

// Etapas que o orquestrador pode gravar. Aprovar, pedir ajuste e mandar para produção são só do Rafael.
const ETAPAS_DO_AGENTE = new Set<EtapaAgente>(["spec", "aguardando_ok", "codando", "em_revisao", "pronto_validar", "para_producao", "pronto_producao", "bloqueado"]);
const ETAPAS_DE_PRODUCAO = new Set<EtapaAgente>(["para_producao", "pronto_producao", "bloqueado"]);
const ANTES_DA_APROVACAO = new Set<EtapaAgente>(["spec", "aguardando_ok", "bloqueado"]);

export type DadosEtapaAgente = { etapa?: unknown; agente?: unknown; link?: unknown; texto?: unknown; autor?: unknown };

// Depois do teste automático na hmg: passou (ou não deu para testar tudo) → o Rafael confere; falhou → ajuste.
const ETAPAS_DEPOIS_DO_TESTE = new Set<EtapaAgente>(["em_homologacao", "ajuste"]);

/** Orquestrador muda a etapa. Sem spec aprovada não passa de "Spec para aprovar". */
export async function etapaPeloAgente(id: number, d: DadosEtapaAgente) {
  const t = await tarefaComAgentes(id);
  const etapa = String(d.etapa ?? "") as EtapaAgente;
  if (t.etapa_agente === "testando_hmg") {
    if (!ETAPAS_DEPOIS_DO_TESTE.has(etapa)) {
      throw new ErroValidacao("Depois do teste na homologação a tarefa vai para em_homologacao (passou) ou ajuste (falhou)");
    }
    await mudarEtapa(t, etapa, { agente: d.agente !== undefined ? texto(d.agente, 40) : undefined });
    const txt = texto(d.texto, 20000);
    if (txt) await registrarEvento(id, d.autor ?? "testador", "registro", txt);
    return;
  }
  if (!ETAPAS_DO_AGENTE.has(etapa)) throw new ErroValidacao("Etapa inválida para o agente");
  if (!t.etapa_agente) throw new ErroValidacao("A tarefa não está com os agentes");
  if (ETAPAS_AGENTE[t.etapa_agente].vez !== "agentes") throw new ErroValidacao("A tarefa está esperando o Rafael");
  // Caminho para produção: só o Rafael abre (Mandar para produção) e o agente só devolve o PR da dev ou trava.
  const emProducao = t.etapa_agente === "para_producao";
  if (emProducao && !ETAPAS_DE_PRODUCAO.has(etapa)) throw new ErroValidacao("A tarefa está indo para produção");
  if (!emProducao && (etapa === "para_producao" || etapa === "pronto_producao")) {
    throw new ErroValidacao("O Rafael ainda não mandou esta tarefa para produção");
  }
  if (!emProducao && !ANTES_DA_APROVACAO.has(etapa) && !(await specAprovada(id))) {
    throw new ErroValidacao("A spec ainda não foi aprovada pelo Rafael");
  }
  const novoLink = d.link !== undefined ? link(d.link) : undefined;
  if (etapa === "pronto_validar" && !(novoLink ?? t.link)) throw new ErroValidacao("Informe o link do PR");
  // O link atual é o do PR da hmg: o de produção precisa vir agora.
  if (etapa === "pronto_producao" && !novoLink) throw new ErroValidacao("Informe o link do PR de produção");
  const agente = d.agente !== undefined ? texto(d.agente, 40) : undefined;
  await mudarEtapa(t, etapa, { agente, link: novoLink });
  const txt = texto(d.texto, 20000);
  if (txt) await registrarEvento(id, d.autor ?? agente ?? "orquestrador", "registro", txt);
}

// ---------- Teste automático em produção (14/12, Rafael) ----------
// Depois que a mudança sobe (pacote de terça/sexta ou urgente), a tarefa fica em conferir_producao com
// teste_producao = "esperando". Passada a espera da publicação, o orquestrador pega uma por vez
// (GET /api/agentes/teste-producao), o agente testador roda o roteiro no app de produção só olhando e navegando,
// com uma conta de teste própria, e devolve o resultado (PATCH /api/agentes/tarefas/:id/teste-producao).
// A tarefa continua em conferir_producao: quem confirma é o Rafael. Falha gera um aviso no WhatsApp; nada é desfeito sozinho.

// A produção leva alguns minutos para publicar depois do merge.
export const ESPERA_TESTE_PRODUCAO_MIN = 15;
// Testando há mais tempo que isso: o agente morreu no meio (VPS reiniciou). Testa de novo.
const TESTE_PRODUCAO_MAX_MIN = 120;
// Falha com outras tarefas ainda em teste: espera juntar num aviso só, até este limite.
const AVISO_PRODUCAO_ESPERA_MAX_MIN = 90;
const RESULTADOS_TESTE_PRODUCAO = new Set(["testando", "passou", "falhou", "nao_testou"]);

/** Próxima tarefa para testar em produção, com histórico e anexos (o roteiro está nele), ou null. */
export async function proximoTesteProducao(): Promise<TarefaFila | null> {
  if ((await estadoAgentes()).pausado) return null;
  const sql = db();
  const [t] = await sql<{ id: number }[]>`
    SELECT tt.id FROM tarefas tt LEFT JOIN atualizacoes a ON a.id = tt.atualizacao_id
    WHERE tt.etapa_agente = 'conferir_producao'
      AND (a.id IS NULL OR a.status = 'publicada')
      AND ((tt.teste_producao = 'esperando' AND tt.teste_producao_em <= now() - make_interval(mins => ${ESPERA_TESTE_PRODUCAO_MIN}))
        OR (tt.teste_producao = 'testando' AND tt.teste_producao_em <= now() - make_interval(mins => ${TESTE_PRODUCAO_MAX_MIN})))
    ORDER BY tt.teste_producao_em, tt.id LIMIT 1`;
  if (!t) return null;
  return { ...(await tarefaComAgentes(t.id)), eventos: await listarEventos(t.id), anexos: await listarAnexos(t.id) };
}

export type DadosTesteProducao = { resultado?: unknown; texto?: unknown; autor?: unknown };

/** O orquestrador avisa que começou ({ resultado: "testando" }) e depois devolve passou, falhou ou nao_testou com o relatório. */
export async function resultadoTesteProducao(id: number, d: DadosTesteProducao) {
  const t = await tarefaComAgentes(id);
  const resultado = String(d.resultado ?? "");
  if (!RESULTADOS_TESTE_PRODUCAO.has(resultado)) throw new ErroValidacao("Resultado inválido (testando, passou, falhou ou nao_testou)");
  const sql = db();
  if (resultado === "testando") {
    if (t.etapa_agente !== "conferir_producao" || !["esperando", "testando"].includes(t.teste_producao ?? "")) {
      throw new ErroValidacao("A tarefa não está esperando o teste em produção");
    }
    await sql`UPDATE tarefas SET teste_producao = 'testando', teste_producao_em = now() WHERE id = ${id}`;
    return;
  }
  // A tarefa saiu de produção no meio do teste (ex.: atualização desfeita): o resultado não vale mais.
  if (t.teste_producao !== "testando") throw new ErroValidacao("A tarefa não está em teste em produção");
  const txt = texto(d.texto, 20000);
  if (!txt) throw new ErroValidacao("Escreva o relatório do teste");
  await sql`UPDATE tarefas SET teste_producao = ${resultado}, teste_producao_em = now(),
    teste_producao_aviso = ${resultado === "falhou" ? "pendente" : null} WHERE id = ${id}`;
  await registrarEvento(id, texto(d.autor, 60) ?? "testador", "registro", txt);
}

/**
 * Rafael pede o teste em produção de tarefas que já estão esperando a conferência (ex.: as de antes do teste
 * existir, ou repetir um teste). Entram na vez do testador na hora, sem a espera da publicação.
 */
export async function pedirTesteProducao(ids: number[], autor: string) {
  if (!ids.length) throw new ErroValidacao("Marque as tarefas que o robô deve testar");
  const sql = db();
  for (const id of ids) {
    const t = await tarefaComAgentes(id);
    if (t.etapa_agente !== "conferir_producao") throw new ErroValidacao(`A tarefa "${t.titulo}" não está esperando conferência em produção`);
    if (t.teste_producao === "esperando" || t.teste_producao === "testando") continue;
    await sql`UPDATE tarefas SET teste_producao = 'esperando', teste_producao_aviso = NULL,
      teste_producao_em = now() - make_interval(mins => ${ESPERA_TESTE_PRODUCAO_MIN}) WHERE id = ${id}`;
    await registrarEvento(id, autor, "registro", "Pediu o teste automático em produção. Um agente testa em alguns minutos, só olhando.");
  }
}

export type AvisoProducao = { ids: number[]; grupoId: string; texto: string };

/**
 * Aviso de falha no teste em produção para o grupo de demandas do WhatsApp (o do Rafael).
 * Junta as falhas do mesmo pacote numa mensagem: espera as outras tarefas terminarem o teste (até um limite).
 */
export async function proximoAvisoProducao(): Promise<AvisoProducao | null> {
  const sql = db();
  const falhas = await sql<{ id: number; titulo: string; espera: boolean }[]>`
    SELECT id, titulo, teste_producao_em <= now() - make_interval(mins => ${AVISO_PRODUCAO_ESPERA_MAX_MIN}) AS espera
    FROM tarefas WHERE teste_producao_aviso = 'pendente' ORDER BY id`;
  if (!falhas.length) return null;
  const [cfg] = await sql<{ grupo: string | null }[]>`SELECT COALESCE(demandas_grupo_id, grupo_id) AS grupo FROM whatsapp WHERE id = 1`;
  if (!cfg?.grupo) return null;
  const [emTeste] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM tarefas
    WHERE etapa_agente = 'conferir_producao' AND teste_producao IN ('esperando', 'testando')`;
  if (emTeste.n > 0 && !falhas.some((f) => f.espera)) return null;
  const base = (process.env.APP_URL || "https://roadmap.useady.com.br").replace(/\/$/, "");
  const linhas = falhas.map((f) => `• ${f.titulo}\n${base}/app/tarefas/${f.id}`).join("\n\n");
  const uma = falhas.length === 1;
  const texto =
    `⚠️ *Teste em produção achou problema* ${uma ? "nesta tarefa" : `em ${falhas.length} tarefas`}:\n\n${linhas}\n\n` +
    `Os prints e o que deu errado estão ${uma ? "na tarefa" : "em cada tarefa"}. Nada foi desfeito sozinho: ` +
    `se for grave, use *Desfazer* na tela Time; se não, peça ajuste na tarefa.`;
  return { ids: falhas.map((f) => f.id), grupoId: cfg.grupo, texto };
}

export async function marcarAvisoProducao(ids: number[], ok: boolean) {
  if (!ids.length) return;
  const sql = db();
  await sql`UPDATE tarefas SET teste_producao_aviso = ${ok ? "enviado" : "falhou"}
    WHERE id IN ${sql(ids)} AND teste_producao_aviso = 'pendente'`;
}

// ---------- Subtarefas e consulta pelos agentes (11/12, Rafael) ----------

// Etapas em que a tarefa ainda não entrou na homologação. Parte que depende dela espera fora da fila.
const ANTES_DA_HMG: EtapaAgente[] = ["na_fila", "spec", "aguardando_ok", "aprovada", "codando", "em_revisao", "ajuste", "pronto_validar", "bloqueado"];

/** Trecho SQL: a tarefa `tt` espera outra que ainda não entrou na homologação. */
function esperandoOutra(sql: ReturnType<typeof db>) {
  return sql`EXISTS (
    SELECT 1 FROM tarefas w WHERE w.id = tt.espera_tarefa_id
      AND w.status NOT IN ('concluida', 'cancelada') AND w.etapa_agente IN ${sql(ANTES_DA_HMG)})`;
}

export const MAX_SUBTAREFAS = 10;
const MAX_SUBTAREFAS_POR_VEZ = 6;

export type DadosSubtarefas = { subtarefas?: unknown; autor?: unknown };
export type SubtarefaCriada = { id: number; titulo: string; espera_tarefa_id: number | null; ja_existia: boolean };

/**
 * O agente dividiu a tarefa em partes: cria as outras partes como tarefas novas, ligadas à principal.
 * Só com a spec da principal aprovada (a divisão estava nela). As partes nascem com a aprovação herdada e
 * entram direto na fila para programar. Com depende_da_anterior (padrão), a parte espera a anterior
 * (ou a principal, para a primeira) entrar na homologação. Repetir o mesmo título não cria de novo.
 */
export async function criarSubtarefas(maeId: number, d: DadosSubtarefas): Promise<SubtarefaCriada[]> {
  const mae = await tarefaComAgentes(maeId);
  if (!mae.etapa_agente) throw new ErroValidacao("A tarefa não está com os agentes");
  if (!(await specAprovada(maeId))) throw new ErroValidacao("A spec da tarefa ainda não foi aprovada pelo Rafael");
  const autor = texto(d.autor, 60) ?? "orquestrador";
  if (!Array.isArray(d.subtarefas) || !d.subtarefas.length) throw new ErroValidacao("Mande a lista de subtarefas");
  if (d.subtarefas.length > MAX_SUBTAREFAS_POR_VEZ) throw new ErroValidacao(`No máximo ${MAX_SUBTAREFAS_POR_VEZ} subtarefas de uma vez`);
  const partes = d.subtarefas.map((bruta, i) => {
    const s = (bruta ?? {}) as Record<string, unknown>;
    const titulo = texto(s.titulo, 300);
    const descricao = texto(s.descricao, 10000);
    if (!titulo) throw new ErroValidacao(`Subtarefa ${i + 1}: falta o título`);
    if (!descricao) throw new ErroValidacao(`Subtarefa ${i + 1}: falta a descrição com os critérios de aceite`);
    const peso = s.peso === undefined || s.peso === null ? mae.peso : Number(s.peso);
    if (![1, 2, 3].includes(peso)) throw new ErroValidacao(`Subtarefa ${i + 1}: peso deve ser 1, 2 ou 3`);
    return { titulo, descricao, peso, depende: s.depende_da_anterior !== false };
  });
  const sql = db();
  return sql.begin(async (tx) => {
    // Trava a principal: duas chamadas ao mesmo tempo não duplicam as partes.
    await tx`SELECT id FROM tarefas WHERE id = ${maeId} FOR UPDATE`;
    const existentes = await tx<{ id: number; titulo: string; espera_tarefa_id: number | null }[]>`
      SELECT id, titulo, espera_tarefa_id FROM tarefas WHERE tarefa_mae_id = ${maeId} ORDER BY id`;
    const porTitulo = new Map(existentes.map((e) => [e.titulo.toLowerCase(), e]));
    const novas = partes.filter((p) => !porTitulo.has(p.titulo.toLowerCase()));
    if (existentes.length + novas.length > MAX_SUBTAREFAS) {
      throw new ErroValidacao(`Uma tarefa pode ter no máximo ${MAX_SUBTAREFAS} subtarefas`);
    }
    const saida: SubtarefaCriada[] = [];
    let anterior = maeId;
    for (const p of partes) {
      const ja = porTitulo.get(p.titulo.toLowerCase());
      if (ja) {
        saida.push({ ...ja, ja_existia: true });
        anterior = ja.id;
        continue;
      }
      const espera = p.depende ? anterior : null;
      const [nova] = await tx<{ id: number }[]>`
        INSERT INTO tarefas (objetivo_id, titulo, peso, responsavel, prazo, descricao, etapa_agente, tarefa_mae_id, espera_tarefa_id)
        VALUES (${mae.objetivo_id}, ${p.titulo}, ${p.peso}, ${mae.responsavel},
                GREATEST(COALESCE(${mae.prazo}::date, hoje()), hoje()), ${p.descricao}, 'aprovada', ${maeId}, ${espera})
        RETURNING id`;
      // Status igual ao da tela Time: parte que espera outra ainda não entrada na homologação fica em A fazer ("Na fila");
      // a que já pode ser pega pelos agentes conta como Fazendo, como qualquer tarefa com spec aprovada.
      await tx`
        UPDATE tarefas tt SET status = 'fazendo', iniciada_em = COALESCE(iniciada_em, hoje())
        WHERE tt.id = ${nova.id} AND NOT ${esperandoOutra(tx as unknown as ReturnType<typeof db>)}`;
      await tx`INSERT INTO tarefa_eventos (tarefa_id, autor, tipo, texto) VALUES
        (${nova.id}, ${autor}, 'envio', ${`Parte da tarefa “${mae.titulo}”, criada pelo agente ao dividir o trabalho.`})`;
      await tx`INSERT INTO tarefa_eventos (tarefa_id, autor, tipo, texto) VALUES
        (${nova.id}, ${autor}, 'aprovacao', ${`Aprovada junto com a spec da tarefa “${mae.titulo}”, que já previa esta parte.`})`;
      saida.push({ id: nova.id, titulo: p.titulo, espera_tarefa_id: espera, ja_existia: false });
      anterior = nova.id;
    }
    const criadas = saida.filter((s) => !s.ja_existia);
    if (criadas.length) {
      const nomes = new Map([[maeId, mae.titulo], ...saida.map((s) => [s.id, s.titulo] as [number, string])]);
      const linhas = criadas.map((s) =>
        `- “${s.titulo}”: ${s.espera_tarefa_id ? `começa quando “${nomes.get(s.espera_tarefa_id)}” entrar na homologação` : "já está na fila"}`);
      await tx`INSERT INTO tarefa_eventos (tarefa_id, autor, tipo, texto) VALUES
        (${maeId}, ${autor}, 'registro', ${`Dividi esta tarefa em partes. As outras partes viraram tarefas no painel, já aprovadas junto com esta spec:\n${linhas.join("\n")}`})`;
    }
    return saida;
  });
}

export type TarefaConsulta = {
  id: number;
  titulo: string;
  objetivo_id: number;
  objetivo_nome: string;
  status: StatusTarefa;
  situacao: string;
  etapa_agente: EtapaAgente | null;
  etapa_nome: string | null;
  prazo: string | null;
  concluida_em: string | null;
  link: string | null;
  em_producao: boolean;
  tarefa_mae_id: number | null;
  espera_tarefa_id: number | null;
  ultima_atividade: string | null;
};

export type FiltroConsulta = { busca?: string | null; situacao?: string | null; objetivo?: string | null; ids?: string | null; limite?: string | null };

const SITUACOES_CONSULTA = new Set(["todas", "abertas", "concluidas", "agentes", "producao"]);

function comNomeDaEtapa<T extends { etapa_agente: EtapaAgente | null }>(t: T) {
  return { ...t, etapa_nome: t.etapa_agente ? ETAPAS_AGENTE[t.etapa_agente]?.nome ?? t.etapa_agente : null };
}

/**
 * Lista enxuta das tarefas para os agentes. situacao: todas (padrão), abertas (nem concluída nem cancelada),
 * concluidas, agentes (com o time agora) ou producao (publicadas em produção). busca procura no título e na descrição.
 */
export async function consultarTarefas(f: FiltroConsulta = {}) {
  const situacao = f.situacao || "todas";
  if (!SITUACOES_CONSULTA.has(situacao)) throw new ErroValidacao("situacao: use todas, abertas, concluidas, agentes ou producao");
  const limite = Math.min(Math.max(Number(f.limite) || 200, 1), 500);
  const ids = (f.ids ?? "").split(",").map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x > 0);
  const objetivo = Number(f.objetivo);
  const busca = texto(f.busca, 200);
  const sql = db();
  const publicado = sql`EXISTS (SELECT 1 FROM tarefa_eventos e WHERE e.tarefa_id = t.id AND e.tipo = 'publicado')`;
  const filtroSituacao = {
    todas: sql`TRUE`,
    abertas: sql`t.status NOT IN ('concluida', 'cancelada')`,
    concluidas: sql`t.status = 'concluida'`,
    agentes: sql`tt.etapa_agente IS NOT NULL`,
    producao: publicado,
  }[situacao as "todas"];
  const linhas = await sql<Omit<TarefaConsulta, "etapa_nome">[]>`
    SELECT t.id, t.titulo, t.objetivo_id, o.nome AS objetivo_nome, t.status, t.situacao, tt.etapa_agente,
           t.prazo, t.concluida_em, t.link, ${publicado} AS em_producao, tt.tarefa_mae_id, tt.espera_tarefa_id,
           (SELECT max(e.criado_em)::text FROM tarefa_eventos e WHERE e.tarefa_id = t.id) AS ultima_atividade
    FROM v_tarefas t JOIN objetivos o ON o.id = t.objetivo_id JOIN tarefas tt ON tt.id = t.id
    WHERE ${filtroSituacao}
      AND ${ids.length ? sql`t.id IN ${sql(ids)}` : sql`TRUE`}
      AND ${Number.isInteger(objetivo) && objetivo > 0 ? sql`t.objetivo_id = ${objetivo}` : sql`TRUE`}
      AND ${busca ? sql`(t.titulo ILIKE ${"%" + busca + "%"} OR tt.descricao ILIKE ${"%" + busca + "%"} OR o.nome ILIKE ${"%" + busca + "%"})` : sql`TRUE`}
    ORDER BY t.id DESC
    LIMIT ${limite}`;
  return { tarefas: linhas.map(comNomeDaEtapa) };
}

export type Parente = {
  id: number;
  titulo: string;
  status: StatusTarefa;
  etapa_agente: EtapaAgente | null;
  etapa_nome: string | null;
  tarefa_mae_id: number | null;
  espera_tarefa_id: number | null;
};

/** A tarefa principal, as subtarefas e a tarefa que esta espera (tela da tarefa e consulta dos agentes). */
export async function parentesDaTarefa(t: Pick<Tarefa, "id" | "tarefa_mae_id" | "espera_tarefa_id">) {
  const linhas = await db()<Omit<Parente, "etapa_nome">[]>`
    SELECT id, titulo, status, etapa_agente, tarefa_mae_id, espera_tarefa_id FROM tarefas
    WHERE id IN (${t.tarefa_mae_id ?? 0}, ${t.espera_tarefa_id ?? 0}) OR tarefa_mae_id = ${t.id} ORDER BY id`;
  const todas: Parente[] = linhas.map(comNomeDaEtapa);
  const espera = todas.find((p) => p.id === t.espera_tarefa_id);
  const esperando = !!espera && !["concluida", "cancelada"].includes(espera.status) && !!espera.etapa_agente && ANTES_DA_HMG.includes(espera.etapa_agente);
  return {
    mae: todas.find((p) => p.id === t.tarefa_mae_id) ?? null,
    subtarefas: todas.filter((p) => p.tarefa_mae_id === t.id),
    // A outra parte ainda não entrou na homologação: esta fica fora da fila dos agentes.
    esperando: esperando ? espera : null,
  };
}

/** Uma tarefa por inteiro para os agentes: descrição, histórico, a principal e as subtarefas. */
export async function consultarTarefa(id: number) {
  const t = await buscarTarefa(id);
  if (!t) return null;
  const sql = db();
  const { mae, subtarefas, esperando } = await parentesDaTarefa(t);
  const [pub] = await sql<{ ok: boolean }[]>`SELECT EXISTS (SELECT 1 FROM tarefa_eventos WHERE tarefa_id = ${id} AND tipo = 'publicado') AS ok`;
  const eventos = (await listarEventos(id)).map((e) => ({ ...e, texto: e.texto.length > 6000 ? e.texto.slice(0, 6000) + "\n[…cortado]" : e.texto }));
  return {
    tarefa: {
      ...comNomeDaEtapa(t),
      em_producao: pub.ok,
      tarefa_mae: mae,
      subtarefas,
      esperando,
      eventos,
      anexos: await listarAnexos(id),
    },
  };
}

export type TarefaFila = Tarefa & { eventos: Evento[]; anexos: AnexoInfo[] };

/** O que o orquestrador deve pegar agora. Com o time pausado, a fila vem vazia. */
export async function filaDosAgentes() {
  const estado = await estadoAgentes();
  if (estado.pausado) return { pausado: true, tarefas: [] as TarefaFila[] };
  const vezAgentes = Object.entries(ETAPAS_AGENTE).filter(([, e]) => e.vez === "agentes").map(([k]) => k);
  const sql = db();
  const tarefas = await sql<Tarefa[]>`
    SELECT ${camposTarefa()}
    FROM v_tarefas t JOIN objetivos o ON o.id = t.objetivo_id JOIN tarefas tt ON tt.id = t.id
    WHERE tt.etapa_agente IN ${sql(vezAgentes)} AND NOT ${esperandoOutra(sql)}
    ORDER BY t.prazo NULLS LAST, t.id`;
  const comEventos = await Promise.all(
    tarefas.map(async (t) => ({ ...t, eventos: await listarEventos(t.id), anexos: await listarAnexos(t.id) })),
  );
  return { pausado: false, tarefas: comEventos };
}

export type EstadoAgentes = { pausado: boolean; ultimo_contato: string | null; erro: string | null };
export type CartaoAgente = { nome: string; tarefa_id: number | null; tarefa_titulo: string | null; acao: string | null; atualizado_em: string | null };

export async function estadoAgentes() {
  const [e] = await db()<EstadoAgentes[]>`SELECT pausado, ultimo_contato::text, erro FROM agentes_estado WHERE id = 1`;
  return e ?? { pausado: false, ultimo_contato: null, erro: null };
}

export async function pausarAgentes(pausado: boolean) {
  await db()`INSERT INTO agentes_estado (id, pausado) VALUES (1, ${pausado}) ON CONFLICT (id) DO UPDATE SET pausado = EXCLUDED.pausado`;
}

export type DadosBatida = { agentes?: unknown; erro?: unknown };
const NOME_AGENTE = /^[a-z0-9_-]{2,40}$/;

/** Sinal de vida do orquestrador, com o que cada agente está fazendo e o último erro (ou nenhum). */
export async function registrarBatida(d: DadosBatida) {
  const lista = d.agentes === undefined ? [] : d.agentes;
  if (!Array.isArray(lista)) throw new ErroValidacao("agentes deve ser uma lista");
  const linhas = lista.map((a) => {
    const nome = String((a as { nome?: unknown })?.nome ?? "");
    if (!NOME_AGENTE.test(nome)) throw new ErroValidacao(`Nome de agente inválido: ${nome}`);
    const tid = (a as { tarefa_id?: unknown }).tarefa_id;
    const tarefa_id = tid === undefined || tid === null || tid === "" ? null : Number(tid);
    if (tarefa_id !== null && (!Number.isInteger(tarefa_id) || tarefa_id <= 0)) throw new ErroValidacao("tarefa_id inválido");
    return { nome, tarefa_id, acao: texto((a as { acao?: unknown }).acao, 300) };
  });
  const sql = db();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO agentes_estado (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
    await tx`UPDATE agentes_estado SET ultimo_contato = now(), erro = ${texto(d.erro, 1000)} WHERE id = 1`;
    for (const l of linhas) {
      // Tarefa apagada no meio do caminho não derruba a batida.
      const [existe] = l.tarefa_id ? await tx`SELECT 1 FROM tarefas WHERE id = ${l.tarefa_id}` : [true];
      const tarefa_id = existe ? l.tarefa_id : null;
      await tx`
        INSERT INTO agentes (nome, tarefa_id, acao, atualizado_em) VALUES (${l.nome}, ${tarefa_id}, ${l.acao}, now())
        ON CONFLICT (nome) DO UPDATE SET tarefa_id = EXCLUDED.tarefa_id, acao = EXCLUDED.acao, atualizado_em = now()`;
    }
  });
  return { pausado: (await estadoAgentes()).pausado };
}

export type TarefaDoTime = Tarefa & {
  ultima_atividade: string | null;
  spec_aprovada: boolean;
  /** Título da tarefa que esta parte espera entrar na homologação (null = não espera nada). */
  esperando_titulo: string | null;
};

/** Tudo o que a tela Time mostra. */
export async function painelDoTime() {
  const sql = db();
  const [estado, cartoes, tarefas] = await Promise.all([
    estadoAgentes(),
    sql<CartaoAgente[]>`
      SELECT a.nome, a.tarefa_id, t.titulo AS tarefa_titulo, a.acao, a.atualizado_em::text
      FROM agentes a LEFT JOIN tarefas t ON t.id = a.tarefa_id
      ORDER BY array_position(ARRAY['orquestrador', 'backend', 'frontend', 'revisor'], a.nome), a.nome`,
    sql<TarefaDoTime[]>`
      SELECT ${camposTarefa()},
        (SELECT max(e.criado_em)::text FROM tarefa_eventos e WHERE e.tarefa_id = t.id) AS ultima_atividade,
        EXISTS (
          SELECT 1 FROM tarefa_eventos a
          WHERE a.tarefa_id = t.id AND a.tipo = 'aprovacao'
            AND a.id > COALESCE((SELECT max(e.id) FROM tarefa_eventos e WHERE e.tarefa_id = t.id AND e.tipo = 'envio'), 0)
        ) AS spec_aprovada,
        (SELECT w.titulo FROM tarefas w WHERE w.id = tt.espera_tarefa_id AND ${esperandoOutra(sql)}) AS esperando_titulo
      FROM v_tarefas t JOIN objetivos o ON o.id = t.objetivo_id JOIN tarefas tt ON tt.id = t.id
      WHERE tt.etapa_agente IS NOT NULL
         -- Última coluna do quadro: publicadas em produção nos últimos 14 dias.
         OR (t.status = 'concluida' AND t.concluida_em >= hoje() - 14
             AND EXISTS (SELECT 1 FROM tarefa_eventos e WHERE e.tarefa_id = t.id AND e.tipo = 'publicado'))
      ORDER BY t.prazo NULLS LAST, t.id`,
  ]);
  return { estado, cartoes, tarefas };
}

/** Para o topo de todas as telas do admin: problema informado pelos agentes e quantas tarefas esperam o Rafael. */
export async function alertaDosAgentes() {
  const vezRafael = Object.entries(ETAPAS_AGENTE).filter(([, e]) => e.vez === "rafael").map(([k]) => k);
  const sql = db();
  const [r] = await sql<{ erro: string | null; esperando: number }[]>`
    SELECT (SELECT erro FROM agentes_estado WHERE id = 1) AS erro,
           (SELECT count(*)::int FROM tarefas WHERE etapa_agente IN ${sql(vezRafael)}) AS esperando`;
  return r;
}

// ---------- anexos (PDF e imagens) ----------
// Ficam no banco (bytea), como a sessão do WhatsApp, para não depender de volume no Easypanel.
// Foto HEIC do iPhone vira JPG ao chegar: abre em qualquer navegador e os agentes conseguem ler.

export const LIMITE_ANEXO_MB = 15;
export const LIMITE_ENVIO_MB = 40;
export const MAX_ANEXOS = 10;

const TIPOS_ANEXO: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
};

/** O que chega do formulário (File do navegador) ou dos testes. */
export type ArquivoEnviado = { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
export type AnexoInfo = {
  id: number;
  evento_id: number | null;
  nome: string;
  tipo: string;
  tamanho: number;
  autor: string;
  criado_em: string;
  /** Endereço na API dos agentes (com AGENTES_API_TOKEN). A tela usa /app/anexos/:id. */
  url: string;
};
export type AnexoPronto = { nome: string; tipo: string; dados: Buffer };

/** Confere o começo do arquivo: a extensão sozinha não garante que é PDF ou imagem. */
function conteudoConfere(tipo: string, b: Buffer) {
  const ascii = (ini: number, fim: number) => b.subarray(ini, fim).toString("latin1");
  switch (tipo) {
    case "application/pdf":
      return ascii(0, 1024).includes("%PDF-");
    case "image/jpeg":
      return b[0] === 0xff && b[1] === 0xd8;
    case "image/png":
      return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "image/gif":
      return ascii(0, 4) === "GIF8";
    case "image/webp":
      return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
    case "image/heic":
    case "image/heif":
      return ascii(4, 8) === "ftyp";
    default:
      return false;
  }
}

async function heicParaJpg(dados: Buffer): Promise<Buffer | null> {
  try {
    const { default: converter } = await import("heic-convert");
    const out = await converter({ buffer: dados as unknown as ArrayBufferLike, format: "JPEG", quality: 0.85 });
    return Buffer.from(out as ArrayBuffer);
  } catch {
    return null; // guarda o original; o Safari abre HEIC
  }
}

function nomeLimpo(nome: string) {
  const s = nome.replace(/[\\/\u0000-\u001f"]/g, "_").trim();
  return (s || "arquivo").slice(-120);
}

/** Valida tipo, tamanho e conteúdo de todos os arquivos antes de gravar qualquer coisa. */
export async function prepararAnexos(arquivos: ArquivoEnviado[]): Promise<AnexoPronto[]> {
  const lista = arquivos.filter((f) => f && f.size > 0);
  if (lista.length > MAX_ANEXOS) throw new ErroValidacao(`Envie no máximo ${MAX_ANEXOS} arquivos de uma vez`);
  const total = lista.reduce((n, f) => n + f.size, 0);
  if (total > LIMITE_ENVIO_MB * 1024 * 1024) throw new ErroValidacao(`Os arquivos juntos passam de ${LIMITE_ENVIO_MB} MB`);
  const out: AnexoPronto[] = [];
  for (const f of lista) {
    const nome = nomeLimpo(f.name);
    const ext = nome.includes(".") ? nome.split(".").pop()!.toLowerCase() : "";
    const tipo = TIPOS_ANEXO[ext];
    if (!tipo) throw new ErroValidacao(`"${nome}": envie PDF ou imagem (JPG, PNG, HEIC, WEBP)`);
    if (f.size > LIMITE_ANEXO_MB * 1024 * 1024) throw new ErroValidacao(`"${nome}" passa de ${LIMITE_ANEXO_MB} MB`);
    const dados = Buffer.from(await f.arrayBuffer());
    if (!conteudoConfere(tipo, dados)) throw new ErroValidacao(`"${nome}" não parece ser um ${ext.toUpperCase()} de verdade`);
    if (tipo === "image/heic" || tipo === "image/heif") {
      const jpg = await heicParaJpg(dados);
      if (jpg) {
        out.push({ nome: nome.replace(/\.(heic|heif)$/i, ".jpg"), tipo: "image/jpeg", dados: jpg });
        continue;
      }
    }
    out.push({ nome, tipo, dados });
  }
  return out;
}

async function gravarAnexos(tarefaId: number, eventoId: number | null, autor: string, prontos: AnexoPronto[]) {
  const sql = db();
  for (const p of prontos) {
    await sql`
      INSERT INTO anexos (tarefa_id, evento_id, nome, tipo, tamanho, dados, autor)
      VALUES (${tarefaId}, ${eventoId}, ${p.nome}, ${p.tipo}, ${p.dados.length}, ${p.dados}, ${autor})`;
  }
}

/** Anexos da própria tarefa (na criação ou no bloco Anexos), fora do histórico. */
export async function anexarNaTarefa(tarefaId: number, autor: string, arquivos: ArquivoEnviado[]) {
  const prontos = await prepararAnexos(arquivos);
  if (!prontos.length) throw new ErroValidacao("Escolha um arquivo para anexar");
  const [existe] = await db()`SELECT 1 FROM tarefas WHERE id = ${tarefaId}`;
  if (!existe) throw new ErroValidacao("Tarefa não encontrada");
  await gravarAnexos(tarefaId, null, autor, prontos);
}

/** Cria a tarefa e guarda os anexos enviados junto. Arquivo inválido não deixa a tarefa pela metade. */
export async function criarTarefaComAnexos(d: DadosTarefa, autor: string, arquivos: ArquivoEnviado[]) {
  const prontos = await prepararAnexos(arquivos);
  const id = await criarTarefa(d);
  await gravarAnexos(id, null, autor, prontos);
  return id;
}

/** Todos os anexos da tarefa (os da tarefa e os do histórico), sem os bytes. */
export async function listarAnexos(tarefaId: number) {
  return db()<AnexoInfo[]>`
    SELECT id, evento_id, nome, tipo, tamanho, autor, criado_em::text, '/api/agentes/anexos/' || id AS url FROM anexos
    WHERE tarefa_id = ${tarefaId} ORDER BY id`;
}

export async function buscarAnexo(id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [a] = await db()<(AnexoInfo & { tarefa_id: number; dados: Buffer })[]>`
    SELECT id, tarefa_id, evento_id, nome, tipo, tamanho, autor, criado_em::text, '' AS url, dados FROM anexos WHERE id = ${id}`;
  return a ?? null;
}

/** Só anexos da tarefa saem; os do histórico ficam, como as mensagens. */
export async function excluirAnexo(tarefaId: number, id: number) {
  const [a] = await db()<{ evento_id: number | null }[]>`SELECT evento_id FROM anexos WHERE id = ${id} AND tarefa_id = ${tarefaId}`;
  if (!a) throw new ErroValidacao("Anexo não encontrado");
  if (a.evento_id) throw new ErroValidacao("Anexos do histórico não podem ser apagados");
  await db()`DELETE FROM anexos WHERE id = ${id}`;
}

// Leitura das views e escrita nas tabelas. Usado pelas telas, pelas server actions e pela API.
import { db } from "./db";
import { hashSenha } from "../../scripts/lib/senha.mjs";
import { ETAPAS_AGENTE, STATUS_TAREFA, type EtapaAgente, type StatusTarefa } from "./rotulos";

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
};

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
           t.prazo, t.iniciada_em, t.concluida_em, t.link, t.situacao, t.sem_prazo, tt.descricao, tt.etapa_agente, tt.agente`;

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
  em_dia: number;
  em_risco: number;
  atrasados: number;
  atrasados_p1: number;
  tarefas: number;
  tarefas_concluidas: number;
  tarefas_atrasadas: number;
  pct: number;
  pct_esperado: number | null;
  pct_real_com_prazo: number | null;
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
  const [saude, fazendo, validacao, concluidas, entregues, atrasados] = await Promise.all([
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
    sql<{ nome: string }[]>`SELECT nome FROM v_objetivos WHERE status = 'atrasado' ORDER BY prioridade, nome`,
  ]);
  return { desde, saude, fazendo, validacao, concluidas, entregues, atrasados };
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
const STATUS_DA_ETAPA: Partial<Record<EtapaAgente, StatusTarefa>> = {
  aprovada: "fazendo",
  codando: "fazendo",
  em_revisao: "fazendo",
  ajuste: "fazendo",
  pronto_validar: "em_validacao",
  em_homologacao: "em_validacao",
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
  if (extra.agente !== undefined) v.agente = extra.agente;
  if (extra.link !== undefined) v.link = extra.link;
  const sql = db();
  await sql`UPDATE tarefas SET ${sql(v)} WHERE id = ${t.id}`;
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
 * Rafael testou na homologação e manda para produção. Um agente monta o PR para a `dev` só com esta mudança.
 * Vale para a tarefa que está na homologação e também para tarefa fora do time com link de PR
 * (ex.: concluída antes deste passo existir, ou PR herdado), para levar o que ficou só na hmg.
 */
export async function mandarParaProducao(id: number, autor: string, obs?: unknown, arquivos: ArquivoEnviado[] = []) {
  const t = await tarefaComAgentes(id);
  if (t.status === "cancelada") throw new ErroValidacao("Tarefa cancelada não vai para produção");
  // Também em "PR para a homologação": o Rafael pode ter feito o merge e testado antes de o orquestrador perceber.
  // Se o PR não entrou na hmg, o orquestrador trava a tarefa explicando, sem abrir nada.
  if (t.etapa_agente && t.etapa_agente !== "em_homologacao" && t.etapa_agente !== "pronto_validar") {
    throw new ErroValidacao("A tarefa ainda não está pronta na homologação");
  }
  if (!t.etapa_agente && !PR_GITHUB.test(t.link ?? "")) {
    throw new ErroValidacao("A tarefa precisa do link do PR da homologação para ir para produção");
  }
  const prontos = await prepararAnexos(arquivos);
  // Concluída antes da hora (só estava na hmg) volta a "Em validação" até o PR de produção entrar.
  await mudarEtapa(t, "para_producao", { agente: null });
  // O link do PR da hmg fica no histórico: o campo link passa a ser o do PR de produção.
  const frase = texto(obs, 5000) ?? "Testado na homologação. Mandar para produção";
  const ev = await registrarEvento(id, autor, "producao", t.link ? `${frase}\n\nPR da homologação: ${t.link}` : frase);
  await gravarAnexos(id, ev, autor, prontos);
}

export type SituacaoPr = { situacao?: unknown; base?: unknown; link?: unknown };

/**
 * O orquestrador acompanha os PRs que esperam o merge do Rafael e avisa o que aconteceu:
 * - PR da hmg com merge → "Na homologação: testar";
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
    if (situacao === "mergeado") {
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

/** Orquestrador muda a etapa. Sem spec aprovada não passa de "Spec para aprovar". */
export async function etapaPeloAgente(id: number, d: DadosEtapaAgente) {
  const t = await tarefaComAgentes(id);
  const etapa = String(d.etapa ?? "") as EtapaAgente;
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
    WHERE tt.etapa_agente IN ${sql(vezAgentes)}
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

export type TarefaDoTime = Tarefa & { ultima_atividade: string | null; spec_aprovada: boolean };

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
        ) AS spec_aprovada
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
type AnexoPronto = { nome: string; tipo: string; dados: Buffer };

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
async function prepararAnexos(arquivos: ArquivoEnviado[]): Promise<AnexoPronto[]> {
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

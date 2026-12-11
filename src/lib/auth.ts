import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";

const COOKIE = "sessao";
const DURACAO_S = 60 * 60 * 24 * 30; // 30 dias

function segredo() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET precisa ter 32 caracteres ou mais");
  return s;
}

function assinar(valor: string) {
  return createHmac("sha256", segredo()).update(valor).digest("base64url");
}

export async function criarSessao(usuarioId: number) {
  const exp = Math.floor(Date.now() / 1000) + DURACAO_S;
  const valor = `${usuarioId}.${exp}`;
  (await cookies()).set(COOKIE, `${valor}.${assinar(valor)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: DURACAO_S,
  });
}

export async function encerrarSessao() {
  (await cookies()).delete(COOKIE);
}

export type Usuario = { id: number; nome: string; email: string; papel: "admin" | "diretor" };

export async function usuarioAtual(): Promise<Usuario | null> {
  const bruto = (await cookies()).get(COOKIE)?.value;
  if (!bruto) return null;
  const [id, exp, sig] = bruto.split(".");
  if (!id || !exp || !sig) return null;
  const esperado = Buffer.from(assinar(`${id}.${exp}`));
  const recebido = Buffer.from(sig);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  const [u] = await db()<Usuario[]>`SELECT id, nome, email, papel FROM usuarios WHERE id = ${Number(id)}`;
  return u ?? null;
}

export async function exigirUsuario(): Promise<Usuario> {
  const u = await usuarioAtual();
  if (!u) redirect("/entrar");
  return u;
}

/** Telas e ações de escrita: só admin. Diretor volta para o roadmap interno. */
export async function exigirAdmin(): Promise<Usuario> {
  const u = await exigirUsuario();
  if (u.papel !== "admin") redirect("/app/roadmap");
  return u;
}

/** Primeira tela depois do login, conforme o perfil. */
export const inicioDe = (u: Usuario) => (u.papel === "admin" ? "/app/tarefas" : "/app/roadmap");

function tokenValido(req: Request, token: string | undefined) {
  if (!token || token.length < 32) return false;
  const h = req.headers.get("authorization") ?? "";
  const recebido = Buffer.from(h.replace(/^Bearer\s+/i, ""));
  const esperado = Buffer.from(token);
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

/** Token da API (Authorization: Bearer ...), para o Claude e scripts. */
export function tokenApiValido(req: Request) {
  return tokenValido(req, process.env.API_TOKEN);
}

/** Token do orquestrador do time de agentes. Separado do API_TOKEN e só vale nas rotas /api/agentes. */
export function tokenAgentesValido(req: Request) {
  return tokenValido(req, process.env.AGENTES_API_TOKEN);
}

/**
 * Token de consulta dos agentes (11/12): o orquestrador da VPS deriva do AGENTES_API_TOKEN e entrega ao Claude Code.
 * Só lê tarefas (/api/agentes/consulta/*). Quem tem esse token não chega ao AGENTES_API_TOKEN nem escreve no painel.
 */
export function tokenConsultaDe(tokenAgentes: string) {
  return createHmac("sha256", tokenAgentes).update("consulta-tarefas").digest("hex");
}

/** Rotas de consulta: aceitam o token de consulta e o do próprio orquestrador. */
export function tokenConsultaValido(req: Request) {
  const t = process.env.AGENTES_API_TOKEN;
  if (!t || t.length < 32) return false;
  return tokenValido(req, t) || tokenValido(req, tokenConsultaDe(t));
}

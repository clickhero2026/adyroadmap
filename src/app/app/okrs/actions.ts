"use server";
// Ações dos OKRs. Quem tem login no roadmap (admin ou diretor) atualiza as metas; só o admin importa o planejamento.
import { revalidatePath } from "next/cache";
import { exigirAdmin, exigirUsuario } from "@/lib/auth";
import { ErroValidacao } from "@/lib/dados";
import { type TipoOkr, desfazerOkr, importarOkr, retirarOkr, salvarOkr } from "@/lib/okr";

type Resposta = { erro?: string; historico?: number | null };

async function responder(fn: () => Promise<number | null | void>): Promise<Resposta> {
  try {
    const historico = (await fn()) ?? null;
    revalidatePath("/app/okrs");
    return { historico };
  } catch (e) {
    if (e instanceof ErroValidacao) return { erro: e.message };
    throw e;
  }
}

export async function acaoSalvarOkr(tipo: TipoOkr, id: number | null, dados: Record<string, unknown>): Promise<Resposta> {
  const eu = await exigirUsuario();
  return responder(() => salvarOkr(tipo, id, dados ?? {}, eu.nome));
}

export async function acaoRetirarOkr(tipo: TipoOkr, id: number): Promise<Resposta> {
  const eu = await exigirUsuario();
  return responder(() => retirarOkr(tipo, id, eu.nome));
}

export async function acaoDesfazerOkr(historico: number): Promise<Resposta> {
  const eu = await exigirUsuario();
  return responder(() => desfazerOkr(historico, eu.nome));
}

export async function acaoImportarOkr(_: Resposta, form: FormData): Promise<Resposta> {
  const eu = await exigirAdmin();
  return responder(() => importarOkr(String(form.get("dados") ?? ""), eu.nome));
}

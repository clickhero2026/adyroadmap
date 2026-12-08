// POST /api/agentes/tarefas/:id/eventos: { autor, texto, tecnico? } registra algo no histórico.
// tecnico: true guarda detalhes para os agentes (a tela mostra fechado).
// Com prints (teste automático na hmg): multipart/form-data com autor, texto, tecnico ("true") e um ou mais
// campos "arquivo" (PNG/JPG/PDF; mesmas regras dos anexos que o Rafael envia: até 10 por registro).
import { registrarEvento, type ArquivoEnviado } from "@/lib/dados";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = rotaAgentes(async (req, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const f = await req.formData();
    const arquivos = f.getAll("arquivo").filter((x): x is File => typeof x !== "string") as ArquivoEnviado[];
    const tipo = f.get("tecnico") === "true" ? "tecnico" : "registro";
    const eventoId = await registrarEvento(id, f.get("autor"), tipo, f.get("texto"), arquivos);
    return { ok: true, evento_id: eventoId };
  }
  const d = (await req.json()) as { autor?: unknown; texto?: unknown; tecnico?: unknown };
  const eventoId = await registrarEvento(id, d.autor, d.tecnico === true ? "tecnico" : "registro", d.texto);
  return { ok: true, evento_id: eventoId };
});

"use server";
// Ações das telas internas. Cada uma confere se quem pede é admin antes de gravar.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirAdmin, exigirUsuario } from "@/lib/auth";
import { pedirDecisao, repetirDecisao } from "@/lib/decisoes";
import { comandoWhatsApp, salvarConfigWhatsApp } from "@/lib/whatsapp";
import { salvarConfigDemandas } from "@/lib/demandas";
import { liberarReuniao, salvarConfigReunioes } from "@/lib/reunioes";
import {
  ErroValidacao,
  atualizarTarefa,
  criarTarefa,
  atualizarArea,
  atualizarUsuario,
  criarArea,
  criarUsuario,
  excluirArea,
  excluirObjetivo,
  excluirTarefa,
  excluirUsuario,
  marcarEntregue,
  salvarObjetivo,
  aprovarSpec,
  mandarParaProducao,
  mandarParaAtualizacao,
  tirarDaAtualizacao,
  guardarTarefa,
  tirarDaGuarda,
  montarAtualizacaoAgora,
  aprovarAtualizacao,
  cancelarAprovacaoAtualizacao,
  desfazerAtualizacao,
  publicadaPorFora,
  confirmarVariasProducao,
  pedirTesteProducao,
  confirmarProducao,
  anexarNaTarefa,
  criarTarefaComAnexos,
  enviarParaAgentes,
  excluirAnexo,
  pausarAgentes,
  pedirAjuste,
  registrarEvento,
  tirarDosAgentes,
} from "@/lib/dados";

function voltar(destino: string, erro?: string): never {
  revalidatePath("/", "layout");
  if (!erro) redirect(destino);
  const url = new URL(destino, "http://x");
  url.searchParams.set("erro", erro);
  redirect(url.pathname + url.search);
}

async function tentar(destino: string, fn: () => Promise<unknown>) {
  await exigirAdmin();
  try {
    await fn();
  } catch (e) {
    if (e instanceof ErroValidacao) voltar(destino, e.message);
    throw e;
  }
  voltar(destino);
}

const campos = (form: FormData) => Object.fromEntries([...form.entries()].filter(([k]) => k !== "anexos"));
/** Arquivos escolhidos no campo de anexos (vem um item vazio quando nada foi escolhido). */
const arquivos = (form: FormData) => form.getAll("anexos").filter((v): v is File => v instanceof File && v.size > 0);
const destinoDe = (form: FormData, padrao: string) => {
  const d = String(form.get("_voltar") ?? "");
  return d.startsWith("/app") ? d : padrao;
};

export async function acaoCriarTarefa(form: FormData) {
  const eu = await exigirAdmin();
  const { _voltar, ...d } = campos(form);
  const anexos = arquivos(form);
  if (!anexos.length) return tentar(destinoDe(form, "/app/tarefas"), () => criarTarefa(d));
  // Com anexo, abre a tarefa criada para conferir o que foi enviado.
  let id = 0;
  try {
    id = await criarTarefaComAnexos(d, eu.nome, anexos);
  } catch (e) {
    if (e instanceof ErroValidacao) voltar(destinoDe(form, "/app/tarefas"), e.message);
    throw e;
  }
  voltar(`/app/tarefas/${id}?voltar=${encodeURIComponent(destinoDe(form, "/app/tarefas"))}`);
}

export async function acaoMudarStatus(form: FormData) {
  const id = Number(form.get("id"));
  await tentar(destinoDe(form, "/app/tarefas"), () => atualizarTarefa(id, { status: form.get("status") }));
}

/** Usado pelo quadro de tarefas (arrastar ou trocar no menu): responde sem redirecionar. */
export async function acaoMoverTarefa(id: number, status: string, prazo?: string): Promise<{ erro?: string }> {
  await exigirAdmin();
  try {
    await atualizarTarefa(id, prazo ? { status, prazo } : { status });
  } catch (e) {
    if (e instanceof ErroValidacao) return { erro: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return {};
}

/** Tela da tarefa: salva sozinho a cada alteração, sem sair da tela. */
export async function acaoAutoSalvarTarefa(form: FormData): Promise<{ erro?: string }> {
  await exigirAdmin();
  const id = Number(form.get("id"));
  const { id: _id, _voltar, ...d } = campos(form);
  // Trocando a área, o objetivo fica vazio até ser escolhido: não salva o objetivo ainda.
  if (d.objetivo_id === "") delete d.objetivo_id;
  try {
    await atualizarTarefa(id, d);
  } catch (e) {
    if (e instanceof ErroValidacao) return { erro: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return {};
}

export async function acaoExcluirTarefa(form: FormData) {
  const id = Number(form.get("id"));
  await tentar(destinoDe(form, "/app/tarefas"), () => excluirTarefa(id));
}

// ---------- time de agentes ----------

/** Ações da tela da tarefa: gravam e voltam para a própria tarefa (com o "voltar" de antes). */
async function naTarefa(form: FormData, fn: (id: number, autor: string) => Promise<unknown>) {
  const eu = await exigirAdmin();
  const id = Number(form.get("id"));
  const destino = `/app/tarefas/${id}?voltar=${encodeURIComponent(destinoDe(form, "/app/tarefas"))}`;
  await tentar(destino, () => fn(id, eu.nome));
}

export async function acaoEnviarAgentes(form: FormData) {
  await naTarefa(form, (id, autor) => enviarParaAgentes(id, autor, form.get("texto"), arquivos(form)));
}

export async function acaoAprovarSpec(form: FormData) {
  await naTarefa(form, (id, autor) => aprovarSpec(id, autor, form.get("texto"), arquivos(form)));
}

export async function acaoMandarProducao(form: FormData) {
  await naTarefa(form, (id, autor) => mandarParaProducao(id, autor, form.get("texto"), arquivos(form)));
}

export async function acaoMandarAtualizacao(form: FormData) {
  await naTarefa(form, (id, autor) => mandarParaAtualizacao(id, autor, form.get("texto"), arquivos(form)));
}

export async function acaoTirarDaAtualizacao(form: FormData) {
  await naTarefa(form, (id, autor) => tirarDaAtualizacao(id, autor));
}

export async function acaoGuardarTarefa(form: FormData) {
  await naTarefa(form, (id, autor) => guardarTarefa(id, autor));
}

export async function acaoTirarDaGuarda(form: FormData) {
  await naTarefa(form, (id, autor) => tirarDaGuarda(id, autor));
}

// Atualização em lote (tela Time).
async function naAtualizacao(form: FormData, fn: (id: number, autor: string) => Promise<unknown>) {
  const eu = await exigirAdmin();
  await tentar(destinoDe(form, "/app/time"), () => fn(Number(form.get("atualizacao")), eu.nome));
}

export async function acaoMontarAtualizacao(form: FormData) {
  await naAtualizacao(form, () => montarAtualizacaoAgora());
}

export async function acaoAprovarAtualizacao(form: FormData) {
  await naAtualizacao(form, (id, autor) => aprovarAtualizacao(id, autor));
}

export async function acaoPublicarAgora(form: FormData) {
  await naAtualizacao(form, (id, autor) => aprovarAtualizacao(id, autor, new Date(), undefined, true));
}

export async function acaoCancelarAprovacao(form: FormData) {
  await naAtualizacao(form, (id) => cancelarAprovacaoAtualizacao(id));
}

export async function acaoPublicadaPorFora(form: FormData) {
  await naAtualizacao(form, (_id, autor) => publicadaPorFora(form.get("link"), autor));
}

export async function acaoDesfazerAtualizacao(form: FormData) {
  await naAtualizacao(form, (id) => desfazerAtualizacao(id));
}

export async function acaoConfirmarVarias(form: FormData) {
  const ids = form.getAll("tarefa").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  await naAtualizacao(form, (_id, autor) => confirmarVariasProducao(ids, autor));
}

export async function acaoTestarProducaoVarias(form: FormData) {
  const ids = form.getAll("tarefa").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  await naAtualizacao(form, (_id, autor) => pedirTesteProducao(ids, autor));
}

export async function acaoTestarProducao(form: FormData) {
  await naTarefa(form, (id, autor) => pedirTesteProducao([id], autor));
}

export async function acaoConfirmarProducao(form: FormData) {
  await naTarefa(form, (id, autor) => confirmarProducao(id, autor, form.get("texto"), arquivos(form)));
}

export async function acaoPedirAjuste(form: FormData) {
  await naTarefa(form, (id, autor) => pedirAjuste(id, autor, form.get("texto"), arquivos(form)));
}

export async function acaoTirarAgentes(form: FormData) {
  await naTarefa(form, (id, autor) => tirarDosAgentes(id, autor));
}

export async function acaoComentarTarefa(form: FormData) {
  await naTarefa(form, (id, autor) => registrarEvento(id, autor, "comentario", form.get("texto"), arquivos(form)));
}

export async function acaoAnexarNaTarefa(form: FormData) {
  await naTarefa(form, (id, autor) => anexarNaTarefa(id, autor, arquivos(form)));
}

export async function acaoExcluirAnexo(form: FormData) {
  await naTarefa(form, (id) => excluirAnexo(id, Number(form.get("anexo"))));
}

export async function acaoPausarAgentes(form: FormData) {
  await tentar("/app/time", () => pausarAgentes(form.get("pausado") === "1"));
}

export async function acaoSalvarObjetivo(form: FormData) {
  const idBruto = Number(form.get("id"));
  const id = Number.isInteger(idBruto) && idBruto > 0 ? idBruto : null;
  const d = campos(form);
  d.publico = form.get("publico") ?? "";
  await exigirAdmin();
  let novoId = id;
  try {
    novoId = await salvarObjetivo(id, d);
  } catch (e) {
    if (e instanceof ErroValidacao) voltar(id ? `/app/objetivos/${id}` : "/app/objetivos/novo", e.message);
    throw e;
  }
  voltar(`/app/objetivos/${novoId}`);
}

export async function acaoMarcarEntregue(form: FormData) {
  const id = Number(form.get("id"));
  const entregue = form.get("entregue") === "1";
  await tentar(`/app/objetivos/${id}`, () => marcarEntregue(id, entregue));
}

export async function acaoExcluirObjetivo(form: FormData) {
  const id = Number(form.get("id"));
  if (form.get("confirmo") !== "sim") voltar(`/app/objetivos/${id}`, "Marque a confirmação para excluir o objetivo");
  await tentar("/app/roadmap", () => excluirObjetivo(id));
}

export async function acaoCriarUsuario(form: FormData) {
  await tentar("/app/usuarios", () => criarUsuario(campos(form)));
}

export async function acaoAtualizarUsuario(form: FormData) {
  const id = Number(form.get("id"));
  await tentar("/app/usuarios", () => atualizarUsuario(id, campos(form)));
}

export async function acaoExcluirUsuario(form: FormData) {
  const id = Number(form.get("id"));
  const eu = await exigirAdmin();
  await tentar("/app/usuarios", () => excluirUsuario(id, eu.id));
}

export async function acaoCriarArea(form: FormData) {
  await tentar("/app/areas", () => criarArea(campos(form)));
}

export async function acaoAtualizarArea(form: FormData) {
  const id = Number(form.get("id"));
  await tentar("/app/areas", () => atualizarArea(id, campos(form)));
}

export async function acaoExcluirArea(form: FormData) {
  const id = Number(form.get("id"));
  await tentar("/app/areas", () => excluirArea(id));
}

// ---------- WhatsApp ----------

async function comandoTela(caminho: "/conectar" | "/desconectar" | "/grupos" | "/enviar", ok: string) {
  await exigirAdmin();
  const erro = await comandoWhatsApp(caminho);
  revalidatePath("/app/whatsapp");
  redirect(erro ? `/app/whatsapp?erro=${encodeURIComponent(erro)}` : `/app/whatsapp?ok=${encodeURIComponent(ok)}`);
}

export async function acaoWhatsAppConectar() {
  await comandoTela("/conectar", "Gerando o QR code…");
}
export async function acaoWhatsAppDesconectar() {
  await comandoTela("/desconectar", "WhatsApp desconectado");
}
export async function acaoWhatsAppGrupos() {
  await comandoTela("/grupos", "Lista de grupos atualizada");
}
export async function acaoWhatsAppEnviar() {
  await comandoTela("/enviar", "Resumo enviado para o grupo");
}
export async function acaoWhatsAppSalvar(form: FormData) {
  await exigirAdmin();
  await salvarConfigWhatsApp({
    grupo_id: String(form.get("grupo_id") ?? ""),
    ativo: form.get("ativo") === "on",
    hora: Number(form.get("hora") ?? 9),
  });
  revalidatePath("/app/whatsapp");
  redirect("/app/whatsapp?ok=" + encodeURIComponent("Configuração salva"));
}

export async function acaoDemandasSalvar(form: FormData) {
  await exigirAdmin();
  await tentar("/app/whatsapp?ok=" + encodeURIComponent("Demandas salvas"), () =>
    salvarConfigDemandas({
      grupo_id: String(form.get("demandas_grupo_id") ?? ""),
      ativo: form.get("demandas_ativo") === "on",
      numeros: String(form.get("demandas_numeros") ?? ""),
    }),
  );
}

export async function acaoReunioesSalvar(form: FormData) {
  await tentar("/app/whatsapp?ok=" + encodeURIComponent("Semanal dos sócios salva"), () =>
    salvarConfigReunioes({
      grupo_id: String(form.get("reunioes_grupo_id") ?? ""),
      ativo: form.get("reunioes_ativo") === "on",
      emails: String(form.get("reunioes_emails") ?? ""),
    }),
  );
}

export async function acaoReuniaoEnviar(form: FormData) {
  const id = Number(form.get("id"));
  await tentar("/app/whatsapp?ok=" + encodeURIComponent("Vai para o grupo em até 2 minutos"), () => liberarReuniao(id));
}

// ---------- decisões do board (admin e diretores) ----------

export async function acaoPedirDecisao(form: FormData) {
  const eu = await exigirUsuario();
  let id = 0;
  try {
    id = await pedirDecisao(
      {
        pergunta: String(form.get("pergunta") ?? ""),
        contexto: String(form.get("contexto") ?? ""),
        pesquisar: form.get("pesquisar") === "on",
        pedidaPor: eu.nome,
      },
      arquivos(form),
    );
  } catch (e) {
    if (e instanceof ErroValidacao) voltar("/app/decisoes", e.message);
    throw e;
  }
  voltar(`/app/decisoes/${id}`);
}

export async function acaoRepetirDecisao(form: FormData) {
  await exigirUsuario();
  const id = Number(form.get("id"));
  try {
    await repetirDecisao(id);
  } catch (e) {
    if (e instanceof ErroValidacao) voltar(`/app/decisoes/${id}`, e.message);
    throw e;
  }
  voltar(`/app/decisoes/${id}`);
}

import { exigirAdmin } from "@/lib/auth";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buscarTarefa, listarAnexos, listarAreas, listarEventos, listarObjetivos, parentesDaTarefa, specAprovada } from "@/lib/dados";
import { PESOS, SITUACAO_TAREFA, STATUS_TAREFA, dataBR } from "@/lib/rotulos";
import { EscolhaObjetivo } from "@/components/EscolhaObjetivo";
import { AgentesTarefa, ListaAnexos } from "@/components/AgentesTarefa";
import { CampoAnexos } from "@/components/CampoAnexos";
import { acaoAnexarNaTarefa, acaoAutoSalvarTarefa, acaoExcluirTarefa } from "../../actions";
import { FormAutoSalvar } from "@/components/FormAutoSalvar";

export default async function EditarTarefa({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erro?: string; voltar?: string }>;
}) {
  await exigirAdmin();
  const id = Number((await params).id);
  const { erro, voltar: v } = await searchParams;
  // Volta para o quadro (com o filtro que estava) ou para o objetivo de onde veio.
  const voltar = v && v.startsWith("/app/") ? v : "/app/tarefas";
  const [t, objetivos, areas, eventos, todosAnexos, aprovada] = await Promise.all([
    buscarTarefa(id),
    listarObjetivos(),
    listarAreas(),
    listarEventos(id),
    listarAnexos(id),
    specAprovada(id),
  ]);
  if (!t) notFound();
  const partes = await parentesDaTarefa(t);
  const linkTarefa = (outra: number) => `/app/tarefas/${outra}?voltar=${encodeURIComponent(voltar)}`;
  // Os anexos das mensagens aparecem no histórico; aqui ficam só os da própria tarefa.
  const anexos = todosAnexos.filter((a) => !a.evento_id);
  const sit = SITUACAO_TAREFA[t.situacao];
  return (
    <div className="wrap pagina-tarefa" style={{ maxWidth: 820 }}>
      <p className="small">
        <Link href={voltar}>← Tarefas</Link> · <Link href={`/app/objetivos/${t.objetivo_id}`}>{t.objetivo_nome}</Link>
      </p>
      <header className="cabecalho">
        <h1>{t.titulo}</h1>
        <div className="badges">
          <span className={`badge ${sit.cor}`}>{sit.nome}</span>
          {t.iniciada_em && <span className="small muted">iniciada {dataBR(t.iniciada_em)}</span>}
          {t.concluida_em && <span className="small muted">concluída {dataBR(t.concluida_em)}</span>}
        </div>
      </header>
      {erro && <div className="erro">{erro}</div>}
      {(partes.mae || partes.esperando || partes.subtarefas.length > 0) && (
        <section className="form bloco-partes">
          {partes.mae && (
            <p>
              Parte da tarefa <Link href={linkTarefa(partes.mae.id)}>{partes.mae.titulo}</Link> (criada pelo agente ao dividir o trabalho).
            </p>
          )}
          {partes.esperando && (
            <p className="small">
              ⏳ Os agentes começam quando <Link href={linkTarefa(partes.esperando.id)}>{partes.esperando.titulo}</Link> entrar na homologação
              (agora: {partes.esperando.etapa_nome}).
            </p>
          )}
          {partes.subtarefas.length > 0 && (
            <>
              <h2>Partes desta tarefa ({partes.subtarefas.length})</h2>
              <ul>
                {partes.subtarefas.map((p) => (
                  <li key={p.id}>
                    <Link href={linkTarefa(p.id)}>{p.titulo}</Link>{" "}
                    <span className="small muted">
                      {p.status === "concluida" ? "concluída" : p.status === "cancelada" ? "cancelada" : p.etapa_nome ?? "fora do time"}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      <FormAutoSalvar acao={acaoAutoSalvarTarefa} className="form">
        <input type="hidden" name="id" value={t.id} />
        <input type="hidden" name="_voltar" value={voltar} />
        <label>
          Título
          <input name="titulo" defaultValue={t.titulo} required maxLength={300} />
        </label>
        <div className="linha">
          <EscolhaObjetivo objetivos={objetivos.filter((o) => o.status !== "cancelado" || o.id === t.objetivo_id)} inicial={t.objetivo_id} todasAreas={areas} />
          <label>
            Status
            <select name="status" defaultValue={t.status}>
              {STATUS_TAREFA.map(([k, nome]) => (
                <option key={k} value={k}>
                  {nome}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="linha">
          <label>
            Peso
            <select name="peso" defaultValue={t.peso}>
              {PESOS.map(([k, nome]) => (
                <option key={k} value={k}>
                  {nome}
                </option>
              ))}
            </select>
          </label>
          <label>
            Prazo
            <input name="prazo" type="date" defaultValue={t.prazo ?? ""} />
          </label>
          <label>
            Responsável
            <input name="responsavel" defaultValue={t.responsavel ?? ""} maxLength={100} />
          </label>
        </div>
        <label>
          Descrição e critérios de aceite
          <textarea
            name="descricao"
            rows={6}
            maxLength={10000}
            defaultValue={t.descricao ?? ""}
            placeholder={"O que precisa ser feito e por quê.\n\nPronto quando:\n- ...\n- ..."}
          />
        </label>
        <label>
          Link (PR, commit ou documento)
          <input name="link" type="url" defaultValue={t.link ?? ""} placeholder="https://" />
        </label>
        {t.link && /^https?:\/\//i.test(t.link) && (
          <div className="acoes">
            <a className="btn" href={t.link} target="_blank" rel="noreferrer">
              Abrir link ↗
            </a>
          </div>
        )}
      </FormAutoSalvar>
      <section className="form bloco-anexos">
        <div className="cabecalho-bloco">
          <h2>Anexos{anexos.length > 0 && ` (${anexos.length})`}</h2>
          <span className="small muted">Prints, fotos e PDFs que ajudam a explicar a tarefa. Os agentes também veem.</span>
        </div>
        <ListaAnexos anexos={anexos} remover={{ id: t.id, voltar }} />
        <form action={acaoAnexarNaTarefa} className="form-limpo">
          <input type="hidden" name="id" value={t.id} />
          <input type="hidden" name="_voltar" value={voltar} />
          <CampoAnexos rotulo="" compacto />
          <div className="acoes">
            <button type="submit">Anexar à tarefa</button>
          </div>
        </form>
      </section>
      <AgentesTarefa t={{ ...t, esperando_titulo: partes.esperando?.titulo ?? null }} eventos={eventos} voltar={voltar} specAprovada={aprovada} />
      <form action={acaoExcluirTarefa}>
        <input type="hidden" name="id" value={t.id} />
        <input type="hidden" name="_voltar" value={voltar} />
        <button type="submit" className="link">
          Excluir tarefa (para tirar da conta sem apagar, use o status Cancelada)
        </button>
      </form>
    </div>
  );
}

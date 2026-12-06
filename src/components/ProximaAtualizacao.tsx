// Atualização em lote na tela Time (06/12): o pacote da próxima subida para produção, as tarefas esperando,
// a conferência em lista depois da publicação e o botão para desfazer.
import Link from "next/link";
import type { PainelAtualizacao, TarefaDaAtualizacao, TarefaDoTime } from "@/lib/dados";
import { AGENDA_ATUALIZACAO, STATUS_ATUALIZACAO, dataHoraBR, janelaBR } from "@/lib/rotulos";
import { TextoFormatado } from "@/components/TextoFormatado";
import {
  acaoAprovarAtualizacao,
  acaoCancelarAprovacao,
  acaoConfirmarVarias,
  acaoDesfazerAtualizacao,
  acaoMontarAtualizacao,
} from "@/app/app/actions";

function ListaTarefas({ tarefas }: { tarefas: TarefaDaAtualizacao[] }) {
  return (
    <ul className="atu-lista">
      {tarefas.map((t) => (
        <li key={t.id}>
          <Link href={`/app/tarefas/${t.id}?voltar=/app/time`}>{t.titulo}</Link>
        </li>
      ))}
    </ul>
  );
}

function Oculto({ id }: { id: number }) {
  return (
    <>
      <input type="hidden" name="atualizacao" value={id} />
      <input type="hidden" name="_voltar" value="/app/time" />
    </>
  );
}

export function ProximaAtualizacao({ p, conferir }: { p: PainelAtualizacao; conferir: TarefaDoTime[] }) {
  const a = p.aberta;
  const s = a ? STATUS_ATUALIZACAO[a.status] : null;
  const dias = AGENDA_ATUALIZACAO.dias.map((d) => ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"][d]).join(" e ");
  return (
    <section className={`form atualizacao${a?.status === "pronta" || a?.status === "travada" ? " sua-vez" : ""}`}>
      <div className="cabecalho-bloco">
        <h2>🗓️ Próxima atualização do app</h2>
        {s && <span className={`badge forte ${s.cor}`}>{s.nome}</span>}
      </div>
      <p className="small muted">
        As tarefas aprovadas na homologação sobem juntas para produção, {dias} às {AGENDA_ATUALIZACAO.horaPublicar}h, para o app reiniciar
        menos vezes. Ao meio-dia um agente junta tudo num pacote só; você aprova o pacote e ele sobe no horário, se os testes passarem.
      </p>

      {!a && !p.esperando.length && <p>Nenhuma tarefa esperando. A próxima janela é {janelaBR(p.proxima)}.</p>}

      {a && (
        <div className="atu-pacote">
          <p>
            <b>
              Pacote com {a.tarefas.length} {a.tarefas.length === 1 ? "tarefa" : "tarefas"}
            </b>
            {a.status === "aprovada" && a.janela && <> · sobe {janelaBR(a.janela)}</>}
            {a.link && (
              <>
                {" "}
                ·{" "}
                <a href={a.link} target="_blank" rel="noreferrer">
                  ver o PR ↗
                </a>
              </>
            )}
          </p>
          <ListaTarefas tarefas={a.tarefas} />
          {a.resumo && <TextoFormatado texto={a.resumo} />}
          {a.erro && (
            <div className="faixa-travada">
              <b>✋ Parou:</b> {a.erro}
            </div>
          )}
          <form className="acoes">
            <Oculto id={a.id} />
            {a.status === "pronta" && (
              <button className="primario" type="submit" formAction={acaoAprovarAtualizacao}>
                ✅ Aprovar pacote (sobe {janelaBR(p.proxima)})
              </button>
            )}
            {a.status === "aprovada" && (
              <button type="submit" formAction={acaoCancelarAprovacao}>
                Cancelar aprovação
              </button>
            )}
            {a.status === "travada" && (
              <button className="primario" type="submit" formAction={acaoMontarAtualizacao}>
                Tentar de novo
              </button>
            )}
          </form>
          {a.status === "aprovada" && (
            <p className="small muted">
              Aprovada por {a.aprovada_por} em {dataHoraBR(a.aprovada_em)}. Para tirar uma tarefa, abra a tarefa e use Tirar da próxima
              atualização: o pacote é montado de novo e pede nova aprovação.
            </p>
          )}
        </div>
      )}

      {p.esperando.length > 0 && (
        <div className="atu-pacote">
          <p>
            <b>
              {p.esperando.length} {p.esperando.length === 1 ? "tarefa aprovada esperando" : "tarefas aprovadas esperando"}
            </b>{" "}
            {a?.status === "aprovada" ? "· vão no pacote seguinte" : `· entram no pacote ${janelaBR(p.proxima).replace(/ às.*/, "")} ao meio-dia`}
          </p>
          <ListaTarefas tarefas={p.esperando} />
          {a?.status !== "aprovada" && a?.status !== "montando" && (
            <form className="acoes">
              <Oculto id={a?.id ?? 0} />
              <button type="submit" formAction={acaoMontarAtualizacao}>
                Montar o pacote agora
              </button>
              <span className="small muted">Monta já; só sobe no horário, depois da sua aprovação.</span>
            </form>
          )}
        </div>
      )}

      {conferir.length > 0 && (
        <form className="atu-pacote">
          <Oculto id={0} />
          <p>
            <b>✋ Conferir em produção</b> · marque o que você viu funcionando no app de verdade
          </p>
          <ul className="atu-lista">
            {conferir.map((t) => (
              <li key={t.id}>
                <label className="atu-check">
                  <input type="checkbox" name="tarefa" value={t.id} defaultChecked />
                  <Link href={`/app/tarefas/${t.id}?voltar=/app/time`}>{t.titulo}</Link>
                </label>
              </li>
            ))}
          </ul>
          <div className="acoes">
            <button className="primario" type="submit" formAction={acaoConfirmarVarias}>
              ✅ Confirmar e concluir as marcadas
            </button>
            <span className="small muted">Se alguma deu problema, desmarque e peça ajuste dentro da tarefa.</span>
          </div>
        </form>
      )}

      {p.recentes.map((r) => (
        <div key={r.id} className="atu-pacote atu-recente">
          <p>
            <span className={`badge ${STATUS_ATUALIZACAO[r.status].cor}`}>{STATUS_ATUALIZACAO[r.status].nome}</span>{" "}
            {r.publicada_em ? `em ${dataHoraBR(r.publicada_em)}` : ""} · {r.tarefas.length || "sem"} {r.tarefas.length === 1 ? "tarefa" : "tarefas"}
            {r.link && (
              <>
                {" "}
                ·{" "}
                <a href={r.link} target="_blank" rel="noreferrer">
                  PR ↗
                </a>
              </>
            )}
            {r.link_desfazer && (
              <>
                {" "}
                ·{" "}
                <a href={r.link_desfazer} target="_blank" rel="noreferrer">
                  PR que desfez ↗
                </a>
              </>
            )}
          </p>
          {r.erro && <div className="aviso">{r.erro}</div>}
          {r.status === "publicada" && (
            <details className="atu-desfazer">
              <summary>Algo quebrou? Desfazer esta atualização</summary>
              <form className="acoes">
                <Oculto id={r.id} />
                <span className="small">
                  Um agente abre o PR que volta a produção para antes desta atualização e faz o merge assim que os testes passarem (uns 15
                  minutos). As tarefas dela voltam para a homologação.
                </span>
                <button type="submit" className="perigo" formAction={acaoDesfazerAtualizacao}>
                  ↩️ Sim, desfazer agora
                </button>
              </form>
            </details>
          )}
        </div>
      ))}
    </section>
  );
}

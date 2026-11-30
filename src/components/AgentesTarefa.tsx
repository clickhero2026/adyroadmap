// Bloco "Time de agentes" e histórico na tela da tarefa.
import type { Evento, Tarefa } from "@/lib/dados";
import { ETAPAS_AGENTE, NOMES_AGENTES, dataHoraBR } from "@/lib/rotulos";
import {
  acaoAprovarSpec,
  acaoComentarTarefa,
  acaoEnviarAgentes,
  acaoPedirAjuste,
  acaoTirarAgentes,
} from "@/app/app/actions";

const TIPO_EVENTO: Record<string, string> = {
  comentario: "comentou",
  registro: "registrou",
  envio: "enviou para os agentes",
  aprovacao: "aprovou a spec",
  ajuste: "pediu ajuste",
  retirada: "tirou dos agentes",
};

const nomeAutor = (a: string) => NOMES_AGENTES[a] ?? a;

function Ocultos({ id, voltar }: { id: number; voltar: string }) {
  return (
    <>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="_voltar" value={voltar} />
    </>
  );
}

export function AgentesTarefa({ t, eventos, voltar }: { t: Tarefa; eventos: Evento[]; voltar: string }) {
  const etapa = t.etapa_agente ? ETAPAS_AGENTE[t.etapa_agente] : null;
  const fechada = ["concluida", "cancelada"].includes(t.status);
  return (
    <>
      <section className="form agentes-tarefa">
        <div className="cabecalho-bloco">
          <h2>Time de agentes</h2>
          {etapa ? (
            <div className="badges">
              <span className={`badge ${etapa.cor}`}>{etapa.nome}</span>
              {t.agente && <span className="small muted">com {nomeAutor(t.agente)}</span>}
            </div>
          ) : (
            <span className="badge mute">Fora do time</span>
          )}
        </div>

        {!t.etapa_agente && !fechada && (
          <form action={acaoEnviarAgentes} className="form-limpo">
            <Ocultos id={t.id} voltar={voltar} />
            <p className="small muted">
              Os agentes leem a descrição acima, escrevem uma spec e esperam sua aprovação antes de programar. Precisa de descrição e prazo salvos.
            </p>
            <label>
              Observação para os agentes (opcional)
              <input name="texto" maxLength={5000} placeholder="Ex.: comece pelo backend" />
            </label>
            <div className="acoes">
              <button className="primario" type="submit" disabled={!t.descricao || !t.prazo}>
                Enviar para os agentes
              </button>
              {(!t.descricao || !t.prazo) && <span className="small muted">Falta {!t.descricao ? "a descrição" : "o prazo"}.</span>}
            </div>
          </form>
        )}

        {etapa?.vez === "agentes" && (
          <p className="small muted">Os agentes estão com a tarefa. Você acompanha o andamento no histórico abaixo.</p>
        )}

        {etapa?.vez === "rafael" && (
          <form className="form-limpo">
            <Ocultos id={t.id} voltar={voltar} />
            <p className="small">
              {t.etapa_agente === "aguardando_ok" && "A spec está no histórico abaixo. Aprove para os agentes começarem, ou peça ajuste."}
              {t.etapa_agente === "pronto_validar" && "O PR está pronto. Teste em homologação e faça o merge, ou peça ajuste."}
              {t.etapa_agente === "bloqueado" && "Os agentes têm uma dúvida (veja no histórico). Responda pedindo ajuste."}
            </p>
            {t.etapa_agente === "pronto_validar" && t.link && (
              <a className="btn" href={t.link} target="_blank" rel="noreferrer">
                Abrir o PR ↗
              </a>
            )}
            <label>
              {t.etapa_agente === "bloqueado" ? "Sua resposta" : "Comentário (obrigatório para pedir ajuste)"}
              <textarea name="texto" rows={3} maxLength={20000} />
            </label>
            <div className="acoes">
              {t.etapa_agente === "aguardando_ok" && (
                <button className="primario" type="submit" formAction={acaoAprovarSpec}>
                  Aprovar spec
                </button>
              )}
              <button className={t.etapa_agente === "aguardando_ok" ? "" : "primario"} type="submit" formAction={acaoPedirAjuste}>
                {t.etapa_agente === "bloqueado" ? "Responder" : "Pedir ajuste"}
              </button>
            </div>
            {t.etapa_agente === "pronto_validar" && (
              <p className="small muted">Depois do merge, mude o status da tarefa para Concluída. Ela sai do time sozinha.</p>
            )}
          </form>
        )}

        {t.etapa_agente && (
          <form action={acaoTirarAgentes}>
            <Ocultos id={t.id} voltar={voltar} />
            <button type="submit" className="link">
              Tirar dos agentes (o status da tarefa fica como está)
            </button>
          </form>
        )}
      </section>

      <section className="form">
        <h2>Histórico</h2>
        {eventos.length === 0 ? (
          <p className="small muted">Nada registrado ainda.</p>
        ) : (
          <ol className="historico">
            {eventos.map((e) => (
              <li key={e.id} className={`evento ev-${e.tipo}`}>
                <div className="small muted">
                  <strong>{nomeAutor(e.autor)}</strong> {TIPO_EVENTO[e.tipo] ?? e.tipo} · {dataHoraBR(e.criado_em)}
                </div>
                <div className="texto-evento">{e.texto}</div>
              </li>
            ))}
          </ol>
        )}
        <form action={acaoComentarTarefa} className="form-limpo">
          <Ocultos id={t.id} voltar={voltar} />
          <label>
            Comentar
            <textarea name="texto" rows={2} maxLength={20000} required />
          </label>
          <div className="acoes">
            <button type="submit">Comentar</button>
          </div>
        </form>
      </section>
    </>
  );
}

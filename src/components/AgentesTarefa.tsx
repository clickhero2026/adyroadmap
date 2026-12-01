// Bloco "Time de agentes" e histórico na tela da tarefa.
// Quando a tarefa espera o Rafael, a decisão (aprovar, pedir ajuste, responder) fica no fim do histórico,
// depois do que ele precisa ler.
import type { Evento, Tarefa } from "@/lib/dados";
import { TextoFormatado } from "@/components/TextoFormatado";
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
  registro: "escreveu",
  tecnico: "registrou detalhes técnicos",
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

const CHAMADA: Record<string, string> = {
  aguardando_ok: "A spec está pronta. Leia o histórico abaixo e, no final, aprove ou peça ajuste.",
  pronto_validar: "O PR está pronto. Veja o resumo no histórico, teste em homologação e faça o merge, ou peça ajuste no final.",
  bloqueado: "Os agentes precisam de você. A pergunta está no fim do histórico; responda logo abaixo dela.",
};

function Decisao({ t, voltar }: { t: Tarefa; voltar: string }) {
  return (
    <form className="form-limpo decisao">
      <Ocultos id={t.id} voltar={voltar} />
      <h3>Sua vez</h3>
      {t.etapa_agente === "pronto_validar" && t.link && (
        <div className="acoes">
          <a className="btn" href={t.link} target="_blank" rel="noreferrer">
            Abrir o PR ↗
          </a>
        </div>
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
  );
}

export function AgentesTarefa({ t, eventos, voltar }: { t: Tarefa; eventos: Evento[]; voltar: string }) {
  const etapa = t.etapa_agente ? ETAPAS_AGENTE[t.etapa_agente] : null;
  const fechada = ["concluida", "cancelada"].includes(t.status);
  const suaVez = etapa?.vez === "rafael";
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
              Os agentes leem a descrição acima, escrevem uma spec e esperam sua aprovação antes de programar. Precisa de descrição e prazo.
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
        {suaVez && (
          <p className="small">
            <a href="#sua-vez">{CHAMADA[t.etapa_agente!]}</a>
          </p>
        )}
      </section>

      <section className="form">
        <h2>Histórico</h2>
        {eventos.length === 0 ? (
          <p className="small muted">Nada registrado ainda.</p>
        ) : (
          <ol className="historico">
            {eventos.map((e) =>
              e.tipo === "tecnico" ? (
                <li key={e.id} className="evento ev-tecnico">
                  <details>
                    <summary className="small muted">
                      Detalhes técnicos (para os agentes) · {nomeAutor(e.autor)} · {dataHoraBR(e.criado_em)}
                    </summary>
                    <div className="texto-evento">{e.texto}</div>
                  </details>
                </li>
              ) : (
                <li key={e.id} className={`evento ev-${e.tipo}`}>
                  <div className="small muted">
                    <strong>{nomeAutor(e.autor)}</strong> {TIPO_EVENTO[e.tipo] ?? e.tipo} · {dataHoraBR(e.criado_em)}
                  </div>
                  <TextoFormatado texto={e.texto} />
                </li>
              ),
            )}
          </ol>
        )}

        <div id="sua-vez">
          {suaVez ? (
            <Decisao t={t} voltar={voltar} />
          ) : (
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
          )}
        </div>

        {t.etapa_agente && (
          <form action={acaoTirarAgentes}>
            <Ocultos id={t.id} voltar={voltar} />
            <button type="submit" className="link">
              Tirar dos agentes (o status da tarefa fica como está)
            </button>
          </form>
        )}
      </section>
    </>
  );
}

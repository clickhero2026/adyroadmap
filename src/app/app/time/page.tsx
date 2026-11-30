// Tela do time de agentes: quem está fazendo o quê, o que espera o Rafael e o botão de pausa.
import Link from "next/link";
import { exigirAdmin } from "@/lib/auth";
import { painelDoTime, type Tarefa } from "@/lib/dados";
import { ETAPAS_AGENTE, NOMES_AGENTES, dataBR, dataHoraBR } from "@/lib/rotulos";
import { AtualizarSozinho } from "@/components/AtualizarSozinho";
import { acaoPausarAgentes } from "../actions";

// O orquestrador dá sinal de vida a cada volta (10 min). Sem sinal por 25 min, avisa.
const LIMITE_MIN = 25;

function ListaTarefas({ tarefas, vazio }: { tarefas: Tarefa[]; vazio: string }) {
  if (!tarefas.length) return <p className="small muted">{vazio}</p>;
  return (
    <ul className="lista-time">
      {tarefas.map((t) => {
        const e = ETAPAS_AGENTE[t.etapa_agente!];
        return (
          <li key={t.id} className="card">
            <h4>
              <Link href={`/app/tarefas/${t.id}?voltar=/app/time`}>{t.titulo}</Link>
            </h4>
            <div className="badges">
              <span className={`badge ${e.cor}`}>{e.nome}</span>
              {t.agente && <span className="small muted">com {NOMES_AGENTES[t.agente] ?? t.agente}</span>}
              <span className="small muted">
                {t.objetivo_nome}
                {t.prazo && ` · prazo ${dataBR(t.prazo)}`}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default async function Time({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  await exigirAdmin();
  const { erro } = await searchParams;
  const { estado, cartoes, tarefas } = await painelDoTime();
  const minutos = estado.ultimo_contato ? (Date.now() - new Date(estado.ultimo_contato).getTime()) / 60000 : null;
  const online = minutos !== null && minutos <= LIMITE_MIN;
  const suaVez = tarefas.filter((t) => ETAPAS_AGENTE[t.etapa_agente!].vez === "rafael");
  const comAgentes = tarefas.filter((t) => ETAPAS_AGENTE[t.etapa_agente!].vez === "agentes");

  return (
    <div className="wrap" style={{ maxWidth: 1000 }}>
      <AtualizarSozinho segundos={60} />
      <header className="cabecalho">
        <div>
          <h1>Time de agentes</h1>
          <p>
            {estado.pausado ? (
              <span className="badge warn">Pausado</span>
            ) : online ? (
              <span className="badge ok">Funcionando</span>
            ) : (
              <span className="badge late">Sem sinal</span>
            )}{" "}
            <span className="small muted">
              {estado.ultimo_contato ? `Último contato ${dataHoraBR(estado.ultimo_contato)}` : "O orquestrador ainda não se conectou."}
            </span>
          </p>
        </div>
        <form action={acaoPausarAgentes}>
          <input type="hidden" name="pausado" value={estado.pausado ? "0" : "1"} />
          <button type="submit" className={estado.pausado ? "primario" : ""}>
            {estado.pausado ? "Retomar o time" : "Pausar o time"}
          </button>
        </form>
      </header>

      {erro && <div className="erro">{erro}</div>}
      {/* Erro informado pelos agentes aparece na faixa vermelha do topo (layout), em todas as telas. */}
      {!estado.pausado && estado.ultimo_contato && !online && (
        <div className="aviso">
          O orquestrador não dá sinal há {Math.round(minutos!)} minutos. A VPS pode estar desligada ou o serviço parado.
        </div>
      )}
      {estado.pausado && (
        <div className="aviso">Com o time pausado, os agentes terminam o passo atual e não pegam nada novo até você retomar.</div>
      )}

      <section>
        <h2 className="secao">Agentes</h2>
        <div className="cartoes-agentes">
          {cartoes.map((a) => (
            <div key={a.nome} className="card">
              <h4>{NOMES_AGENTES[a.nome] ?? a.nome}</h4>
              {a.tarefa_id ? (
                <p>
                  <Link href={`/app/tarefas/${a.tarefa_id}?voltar=/app/time`}>{a.tarefa_titulo}</Link>
                </p>
              ) : (
                <p>Livre</p>
              )}
              {a.acao && <p className="small">{a.acao}</p>}
              <p className="small muted">{a.atualizado_em ? `Atualizado ${dataHoraBR(a.atualizado_em)}` : "Ainda sem atividade"}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="secao">Esperando você ({suaVez.length})</h2>
        <ListaTarefas tarefas={suaVez} vazio="Nada esperando você." />
      </section>

      <section>
        <h2 className="secao">Com os agentes ({comAgentes.length})</h2>
        <ListaTarefas
          tarefas={comAgentes}
          vazio="Nenhuma tarefa com os agentes. Para enviar uma, abra a tarefa, escreva a descrição e use Enviar para os agentes."
        />
      </section>
    </div>
  );
}

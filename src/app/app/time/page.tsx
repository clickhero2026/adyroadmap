// Tela do time de agentes em quadro (kanban): uma coluna por etapa, da tarefa enviada até produção.
// As colunas que dependem do Rafael ficam em destaque; tarefas travadas aparecem numa faixa acima do quadro.
import Link from "next/link";
import { exigirAdmin } from "@/lib/auth";
import { painelDaAtualizacao, painelDoTime, painelGuardadas, type TarefaDoTime } from "@/lib/dados";
import { ETAPAS_AGENTE, FLUXO_AGENTES, NOMES_AGENTES, TESTE_PRODUCAO, colunaDoFluxo, dataBR, dataHoraBR, haQuantoTempo, hojeSP } from "@/lib/rotulos";
import { AtualizarSozinho } from "@/components/AtualizarSozinho";
import { ProximaAtualizacao } from "@/components/ProximaAtualizacao";
import { Guardadas } from "@/components/Guardadas";
import { acaoPausarAgentes } from "../actions";

// O orquestrador dá sinal de vida a cada volta (10 min). Sem sinal por 25 min, avisa.
const LIMITE_MIN = 25;

// 19/12 (Rafael achou a tela lenta): com 100+ tarefas numa coluna, cada atualização da tela redesenhava
// centenas de cartões. Cada coluna mostra no máximo este tanto; o resto fica no aviso no fim da coluna.
// "Conferir em produção" já tem a lista completa (com as caixinhas) no bloco da próxima atualização.
const MAX_CARTOES = 12;
// Tela aberta o dia todo: atualiza a cada 30 s (antes 10 s), e só com a aba à vista.
const ATUALIZAR_S = 30;

const ICONE_AGENTE: Record<string, string> = { orquestrador: "🧭", backend: "🛠️", frontend: "🎨", revisor: "🔍", testador: "🧪" };

// O que o Rafael faz em cada etapa que espera por ele.
const ACAO_CARTAO: Record<string, string> = {
  bloqueado: "Responder",
  aguardando_ok: "Ler e aprovar",
  pronto_validar: "Fazer o merge na homologação",
  em_homologacao: "Testar e aprovar",
  pronto_producao: "Urgente: aprovar o PR de produção",
  conferir_producao: "Conferir e concluir",
};

function Cartao({ t, humano }: { t: TarefaDoTime; humano: boolean }) {
  const e = t.etapa_agente ? ETAPAS_AGENTE[t.etapa_agente] : null;
  const hoje = hojeSP();
  const atrasada = t.prazo && t.prazo < hoje && t.status !== "concluida";
  return (
    <li className={`kcard${humano ? " humano" : ""}${t.etapa_agente === "bloqueado" ? " travada" : ""}`}>
      <Link prefetch={false} href={`/app/tarefas/${t.id}?voltar=/app/time`} className="kcard-link">
        <span className="kcard-objetivo">{t.objetivo_nome}</span>
        <span className="kcard-titulo">{t.titulo}</span>
        <span className="kcard-meta">
          {t.etapa_agente === "ajuste" && <span className="badge warn">Ajuste pedido</span>}
          {t.etapa_agente === "aprovada" &&
            (t.esperando_titulo ? (
              <span className="badge">Espera “{t.esperando_titulo}” entrar na homologação</span>
            ) : (
              <span className="badge ok">Spec aprovada</span>
            ))}
          {t.etapa_agente === "testando_hmg" && <span className="badge ok">🧪 Agente testando</span>}
          {t.etapa_agente === "na_atualizacao" && t.fora_motivo && (
            <span className="badge" title={t.fora_motivo}>
              Ficou fora do último pacote: tenta de novo no próximo
            </span>
          )}
          {t.etapa_agente === "conferir_producao" && t.teste_producao && TESTE_PRODUCAO[t.teste_producao] && (
            <span className={`badge ${TESTE_PRODUCAO[t.teste_producao].cor}`}>{TESTE_PRODUCAO[t.teste_producao].nome}</span>
          )}
          {t.agente && (
            <span className="kcard-agente">
              {ICONE_AGENTE[t.agente] ?? "🤖"} {NOMES_AGENTES[t.agente] ?? t.agente}
            </span>
          )}
          {t.status === "concluida" ? (
            t.concluida_em && <span className="kcard-data ok">✓ {dataBR(t.concluida_em).slice(0, 5)}</span>
          ) : (
            t.prazo && <span className={`kcard-data${atrasada ? " late" : ""}`}>prazo {dataBR(t.prazo).slice(0, 5)}</span>
          )}
        </span>
        {e?.vez === "rafael" && (
          <span className="kcard-acao">
            {ACAO_CARTAO[t.etapa_agente!] ?? "Abrir"} →
          </span>
        )}
        {t.ultima_atividade && <span className="kcard-tempo">atualizada {haQuantoTempo(t.ultima_atividade)}</span>}
      </Link>
    </li>
  );
}

export default async function Time({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  await exigirAdmin();
  const { erro } = await searchParams;
  const [{ estado, cartoes, tarefas }, atualizacao, guardadas] = await Promise.all([painelDoTime(), painelDaAtualizacao(), painelGuardadas()]);
  const minutos = estado.ultimo_contato ? (Date.now() - new Date(estado.ultimo_contato).getTime()) / 60000 : null;
  const online = minutos !== null && minutos <= LIMITE_MIN;

  const travadas = tarefas.filter((t) => t.etapa_agente === "bloqueado");
  const porColuna = new Map<string, TarefaDoTime[]>(FLUXO_AGENTES.map((c) => [c.chave, []]));
  for (const t of tarefas) {
    const c = colunaDoFluxo(t, t.spec_aprovada);
    if (c) porColuna.get(c)!.push(t);
  }
  // Em produção: as mais recentes primeiro.
  porColuna.get("producao")!.sort((a, b) => (b.concluida_em ?? "").localeCompare(a.concluida_em ?? ""));
  const esperando = tarefas.filter((t) => t.etapa_agente && ETAPAS_AGENTE[t.etapa_agente].vez === "rafael").length;

  return (
    <div className="wrap time" style={{ maxWidth: 1480 }}>
      <AtualizarSozinho segundos={ATUALIZAR_S} />
      <header className="cabecalho">
        <div>
          <h1>Time de agentes</h1>
          <p>
            {estado.pausado ? (
              <span className="badge forte warn">⏸ Pausado</span>
            ) : online ? (
              <span className="badge forte done">● Funcionando</span>
            ) : (
              <span className="badge forte late">● Sem sinal</span>
            )}{" "}
            <span className="small muted">
              {estado.ultimo_contato ? `Último contato ${dataHoraBR(estado.ultimo_contato)}` : "O orquestrador ainda não se conectou."}
            </span>
          </p>
        </div>
        <div className="time-topo-dir">
          <div className={`placar${esperando ? " ativo" : ""}`}>
            <span className="placar-n">{esperando}</span>
            <span className="placar-l">{esperando === 1 ? "tarefa espera você" : "tarefas esperam você"}</span>
          </div>
          <form action={acaoPausarAgentes}>
            <input type="hidden" name="pausado" value={estado.pausado ? "0" : "1"} />
            <button type="submit" className={estado.pausado ? "primario" : ""}>
              {estado.pausado ? "▶ Retomar o time" : "⏸ Pausar o time"}
            </button>
          </form>
        </div>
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

      <section className="agentes-faixa" aria-label="Agentes">
        {cartoes.map((a) => (
          <div key={a.nome} className={`agente-chip${a.tarefa_id ? " ocupado" : ""}`}>
            <span className="agente-ico" aria-hidden>
              {ICONE_AGENTE[a.nome] ?? "🤖"}
            </span>
            <span className="agente-txt">
              <b>
                {NOMES_AGENTES[a.nome] ?? a.nome} <span className={`luz${a.tarefa_id ? " on" : ""}`} aria-hidden />
                <span className="small muted">{a.tarefa_id ? "trabalhando" : "livre"}</span>
              </b>
              {a.tarefa_id ? (
                <Link prefetch={false} href={`/app/tarefas/${a.tarefa_id}?voltar=/app/time`} className="small" title={a.acao ?? undefined}>
                  {a.acao ?? a.tarefa_titulo}
                </Link>
              ) : (
                <span className="small muted">{a.atualizado_em ? `visto ${haQuantoTempo(a.atualizado_em)}` : "ainda sem atividade"}</span>
              )}
            </span>
          </div>
        ))}
      </section>

      {travadas.length > 0 && (
        <section className="faixa-travadas">
          <h2>
            ✋ Travadas: precisam da sua resposta <span className="kcount">{travadas.length}</span>
          </h2>
          <ul className="kcards linha">
            {travadas.map((t) => (
              <Cartao key={t.id} t={t} humano />
            ))}
          </ul>
        </section>
      )}

      <ProximaAtualizacao p={atualizacao} conferir={tarefas.filter((t) => t.etapa_agente === "conferir_producao")} />

      <Guardadas grupos={guardadas} />

      <p className="so-celular dica-deslizar">Deslize para o lado para ver as outras etapas →</p>
      <div className="kanban-rolagem">
        <ol className="kanban" style={{ ["--cols" as string]: FLUXO_AGENTES.length }}>
          {FLUXO_AGENTES.map((c, i) => {
            const lista = porColuna.get(c.chave)!;
            // As colunas que esperam o Rafael mostram tudo, menos a de conferir (a lista completa está acima).
            const limitar = !c.humano || c.chave === "conferir";
            const visiveis = limitar ? lista.slice(0, MAX_CARTOES) : lista;
            const resto = lista.length - visiveis.length;
            return (
              <li key={c.chave} className={`kcol k-${c.chave}${c.humano ? " humano" : ""}${c.humano && lista.length ? " com-itens" : ""}`}>
                <header className="kcol-topo">
                  <span className="kcol-passo">{c.humano ? "✋" : c.chave === "producao" ? "🚀" : i + 1}</span>
                  <span className="kcol-nome">
                    {c.nome}
                    <span className="kcol-dica">{c.dica}</span>
                  </span>
                  <span className="kcount">{lista.length}</span>
                </header>
                {c.humano && <div className="kcol-selo">Sua vez</div>}
                {lista.length ? (
                  <ul className="kcards">
                    {visiveis.map((t) => (
                      <Cartao key={t.id} t={t} humano={c.humano} />
                    ))}
                    {resto > 0 && (
                      <li className="kmais small muted">
                        {c.chave === "conferir"
                          ? `E mais ${resto}. A lista completa, para marcar e confirmar, está em “conferir”, no bloco Próxima atualização do app.`
                          : c.chave === "producao"
                            ? `E mais ${resto} conferidas nos últimos 14 dias (aparecem as mais recentes).`
                            : `E mais ${resto}. Veja todas na tela Tarefas.`}
                      </li>
                    )}
                  </ul>
                ) : (
                  <p className="kvazio">{c.humano ? "Nada esperando você" : "—"}</p>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <p className="small muted">
        Para enviar uma tarefa ao time, abra a tarefa, escreva a descrição e use <b>Enviar para os agentes</b>. A tela atualiza sozinha a cada {ATUALIZAR_S} segundos enquanto está aberta na frente.
      </p>
    </div>
  );
}

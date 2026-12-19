// Atualização em lote na tela Time (06/12): o pacote da próxima subida para produção, as tarefas esperando,
// a conferência em lista depois da publicação e o botão para desfazer.
// 07/12: cada parte vira uma linha só (contagem + quando + botão); as listas abrem em "ver lista",
// para o quadro do time continuar na primeira dobra.
import Link from "next/link";
import type { ReactNode } from "react";
import type { PainelAtualizacao, TarefaDaAtualizacao, TarefaDoTime } from "@/lib/dados";
import { STATUS_ATUALIZACAO, TESTE_PRODUCAO, dataHoraBR, janelaBR, proximaJanela } from "@/lib/rotulos";
import { TextoFormatado } from "@/components/TextoFormatado";
import { Recolhivel } from "@/components/Recolhivel";
import {
  acaoAprovarAtualizacao,
  acaoCancelarAprovacao,
  acaoConfirmarVarias,
  acaoDesfazerAtualizacao,
  acaoMontarAtualizacao,
  acaoPublicadaPorFora,
  acaoPublicarAgora,
  acaoTestarProducaoVarias,
} from "@/app/app/actions";

// Tarefas que o robô ainda não testou nesta subida (ou que dá para testar de novo).
const SEM_TESTE = new Set(["", "pulado", "nao_testou", "falhou", "passou"]);

// Selo do robô só enquanto a tarefa espera a conferência; depois de confirmada não polui a lista.
function SeloTeste({ t }: { t: { teste_producao: string | null; etapa_agente: string | null } }) {
  const s = t.teste_producao && t.etapa_agente === "conferir_producao" ? TESTE_PRODUCAO[t.teste_producao] : null;
  return s ? <span className={`badge ${s.cor}`}>{s.nome}</span> : null;
}

function ListaTarefas({ tarefas }: { tarefas: TarefaDaAtualizacao[] }) {
  return (
    <ul className="atu-lista">
      {tarefas.map((t) => (
        <li key={t.id}>
          <Link prefetch={false} href={`/app/tarefas/${t.id}?voltar=/app/time`}>{t.titulo}</Link> <SeloTeste t={t} />
          {t.fora_motivo && <span className="muted"> · ficou fora do último pacote: {t.fora_motivo}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * "teste em produção: 12 de 13 passaram, 1 falhou" (só tarefas testadas ou na vez do teste).
 * 19/12: só conta as que ainda esperam a conferência do Rafael. Depois que ele confirma (ou a tarefa sai
 * por outro caminho), o resultado do robô não importa mais e o aviso vermelho some.
 */
function resumoTeste(tarefas: TarefaDaAtualizacao[]) {
  const com = tarefas.filter((t) => t.etapa_agente === "conferir_producao" && t.teste_producao && t.teste_producao !== "pulado");
  if (!com.length) return null;
  const conta = (s: string) => com.filter((t) => t.teste_producao === s).length;
  const pendentes = conta("esperando") + conta("testando");
  const partes = [`${conta("passou")} de ${com.length} passaram`];
  if (conta("falhou")) partes.push(n(conta("falhou"), "falhou", "falharam"));
  if (conta("nao_testou")) partes.push(`${conta("nao_testou")} sem teste`);
  if (pendentes) partes.push(`${pendentes} em teste`);
  return { texto: `teste em produção: ${partes.join(", ")}`, falhou: conta("falhou") > 0 };
}

function Oculto({ id }: { id: number }) {
  return (
    <>
      <input type="hidden" name="atualizacao" value={id} />
      <input type="hidden" name="_voltar" value="/app/time" />
    </>
  );
}

function Botao({ id, acao, children, primario }: { id: number; acao: (f: FormData) => Promise<void>; children: ReactNode; primario?: boolean }) {
  return (
    <form className="atu-form">
      <Oculto id={id} />
      <button type="submit" className={primario ? "primario" : undefined} formAction={acao}>
        {children}
      </button>
    </form>
  );
}

const n = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;

function ResumoTeste({ tarefas }: { tarefas: TarefaDaAtualizacao[] }) {
  const r = resumoTeste(tarefas);
  if (!r) return null;
  return <span className={r.falhou ? "atu-teste-falhou" : "muted"}> · {r.falhou ? "❌" : "🧪"} {r.texto}</span>;
}

export function ProximaAtualizacao({ p, conferir }: { p: PainelAtualizacao; conferir: TarefaDoTime[] }) {
  const a = p.aberta;
  const s = a ? STATUS_ATUALIZACAO[a.status] : null;
  const vazio = !a && !p.esperando.length && !conferir.length && !p.recentes.length;
  const suaVez = a?.status === "pronta" || a?.status === "travada" || conferir.length > 0;
  const diaPacote = janelaBR(p.proxima).replace(/ às.*/, "");
  // 09/12: o Rafael não entendia se as esperando iam no pacote de cima. Os textos dizem quando entram e o que o botão faz.
  const juntaNoPacote = a?.status === "pronta" || a?.status === "travada";
  const diaSeguinte = a?.janela ? janelaBR(proximaJanela(new Date(a.janela))).replace(/ às.*/, "") : diaPacote;
  const textoEsperando =
    a?.status === "aprovada"
      ? `não entram no pacote aprovado; vão no de ${diaSeguinte}`
      : juntaNoPacote
        ? `não estão no pacote acima. Juntar refaz o pacote com elas e pede sua aprovação de novo; sem isso, vão no próximo pacote`
        : `entram no pacote ${diaPacote} ao meio-dia`;

  return (
    <section className={`form atualizacao atu-compacta${suaVez ? " sua-vez" : ""}`}>
      <p className="atu-titulo">
        <b>🗓️ Próxima atualização do app</b>
        {vazio && <span className="muted">Nenhuma tarefa esperando. A próxima janela é {janelaBR(p.proxima)}.</span>}
      </p>

      {a && s && (
        <Recolhivel
          resumo={
            <>
              <span className={`badge forte ${s.cor}`}>{s.nome}</span> <b>Pacote com {n(a.tarefas.length, "tarefa", "tarefas")}</b>
              {a.status === "aprovada" && a.janela && <> · sobe {janelaBR(a.janela)}</>}
              {a.link && (
                <>
                  {" "}
                  ·{" "}
                  <a href={a.link} target="_blank" rel="noreferrer">
                    PR ↗
                  </a>
                </>
              )}
            </>
          }
          acoes={
            <>
              {a.status === "pronta" && (
                <Botao id={a.id} acao={acaoAprovarAtualizacao} primario>
                  ✅ Aprovar pacote (sobe {janelaBR(p.proxima)})
                </Botao>
              )}
              {a.status === "pronta" && (
                <Botao id={a.id} acao={acaoPublicarAgora}>
                  🚀 Aprovar e publicar agora
                </Botao>
              )}
              {a.status === "aprovada" && (
                <Botao id={a.id} acao={acaoCancelarAprovacao}>
                  Cancelar aprovação
                </Botao>
              )}
              {a.status === "travada" && (
                <Botao id={a.id} acao={acaoMontarAtualizacao} primario>
                  Tentar de novo
                </Botao>
              )}
            </>
          }
        >
          <ListaTarefas tarefas={a.tarefas} />
          {a.resumo && <TextoFormatado texto={a.resumo} />}
          {a.status === "pronta" && (
            <p className="small muted">
              Publicar agora é a exceção: sobe assim que os testes passarem, sem esperar {diaPacote}. O app reinicia por alguns
              minutos nessa hora.
            </p>
          )}
          {a.status === "aprovada" && (
            <p className="small muted">
              Aprovada por {a.aprovada_por} em {dataHoraBR(a.aprovada_em)}. Para tirar uma tarefa, abra a tarefa e use Tirar da próxima
              atualização: o pacote é montado de novo e pede nova aprovação.
            </p>
          )}
        </Recolhivel>
      )}
      {a?.erro && (
        <div className="faixa-travada">
          <b>✋ Parou:</b> {a.erro}
        </div>
      )}
      {a && a.status !== "montando" && a.status !== "aprovada" && (
        <Recolhivel rotulo="abrir" resumo={<span className="muted">Já subiu para produção por fora do painel (merge feito à mão)?</span>}>
          <form action={acaoPublicadaPorFora} className="atu-por-fora">
            <Oculto id={a.id} />
            <p className="small muted">
              Use só quando o merge para produção já foi feito no GitHub. O pacote vira publicado com esse link, e todas as tarefas
              aprovadas e guardadas vão para &quot;Conferir em produção&quot;. Não dá para desfazer pelo painel.
            </p>
            <input name="link" type="url" required placeholder="https://github.com/.../pull/700" aria-label="Link do PR que subiu" />
            <button type="submit">Marcar como publicada</button>
          </form>
        </Recolhivel>
      )}

      {p.esperando.length > 0 && (
        <Recolhivel
          resumo={
            <>
              <b>{n(p.esperando.length, "tarefa aprovada esperando", "tarefas aprovadas esperando")}</b>{" "}
              <span className="muted">· {textoEsperando}</span>
            </>
          }
          acoes={
            a?.status !== "aprovada" &&
            a?.status !== "montando" && (
              <Botao id={a?.id ?? 0} acao={acaoMontarAtualizacao}>
                {juntaNoPacote ? "Juntar ao pacote acima" : "Montar o pacote agora"}
              </Botao>
            )
          }
        >
          <ListaTarefas tarefas={p.esperando} />
        </Recolhivel>
      )}

      {conferir.length > 0 && (
        <Recolhivel
          rotulo="conferir"
          resumo={
            <>
              <b>✋ {n(conferir.length, "tarefa para conferir", "tarefas para conferir")} em produção</b>{" "}
              <span className="muted">· marque o que você viu funcionando no app de verdade</span>
            </>
          }
        >
          <form className="atu-conferir">
            <Oculto id={0} />
            <ul className="atu-lista">
              {conferir.map((t) => (
                <li key={t.id}>
                  <label className="atu-check">
                    <input type="checkbox" name="tarefa" value={t.id} defaultChecked={t.teste_producao !== "falhou"} />
                    <Link prefetch={false} href={`/app/tarefas/${t.id}?voltar=/app/time`}>{t.titulo}</Link> <SeloTeste t={t} />
                  </label>
                </li>
              ))}
            </ul>
            <div className="acoes">
              <button className="primario" type="submit" formAction={acaoConfirmarVarias}>
                ✅ Confirmar e concluir as marcadas
              </button>
              {conferir.some((t) => SEM_TESTE.has(t.teste_producao ?? "")) && (
                <button
                  type="submit"
                  formAction={acaoTestarProducaoVarias}
                  title="O robô testa as marcadas no app de produção, só olhando. As que já estão em teste ficam como estão."
                >
                  🧪 Testar em produção as marcadas
                </button>
              )}
              <span className="small muted">Se alguma deu problema, desmarque e peça ajuste dentro da tarefa.</span>
            </div>
          </form>
        </Recolhivel>
      )}

      {p.recentes.map((r) => (
        <Recolhivel
          key={r.id}
          rotulo={r.status === "publicada" ? "detalhes e desfazer" : "detalhes"}
          resumo={
            <span className="atu-recente">
              <span className={`badge ${STATUS_ATUALIZACAO[r.status].cor}`}>{STATUS_ATUALIZACAO[r.status].nome}</span>{" "}
              {r.publicada_em ? `em ${dataHoraBR(r.publicada_em)} · ` : ""}
              {r.tarefas.length ? n(r.tarefas.length, "tarefa", "tarefas") : "sem tarefas"}
              <ResumoTeste tarefas={r.tarefas} />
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
            </span>
          }
        >
          {r.tarefas.length > 0 && <ListaTarefas tarefas={r.tarefas} />}
          {r.erro && <div className="aviso">{r.erro}</div>}
          {r.status === "publicada" && (
            <form className="acoes atu-desfazer">
              <Oculto id={r.id} />
              <span className="small">
                Algo quebrou? Um agente abre o PR que volta a produção para antes desta atualização e faz o merge assim que os testes passarem
                (uns 15 minutos). As tarefas dela voltam para a homologação.
              </span>
              <button type="submit" className="perigo" formAction={acaoDesfazerAtualizacao}>
                ↩️ Desfazer esta atualização
              </button>
            </form>
          )}
        </Recolhivel>
      ))}
    </section>
  );
}

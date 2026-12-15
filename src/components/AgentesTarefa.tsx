// Bloco "Time de agentes" e histórico na tela da tarefa.
// O histórico é uma linha do tempo: separador por dia, cada mensagem num cartão com autor, tipo e hora.
// Quando a tarefa espera o Rafael, a decisão (aprovar, pedir ajuste, responder) fica no fim do histórico,
// depois do que ele precisa ler.
import type { AnexoInfo, Evento, Tarefa } from "@/lib/dados";
import { TextoFormatado } from "@/components/TextoFormatado";
import { CampoAnexos } from "@/components/CampoAnexos";
import { blocos } from "@/lib/formatacao";
import {
  ETAPAS_AGENTE,
  FLUXO_AGENTES,
  NOMES_AGENTES,
  colunaDoFluxo,
  dataHoraBR,
  diaBR,
  hojeSP,
  horaBR,
  janelaBR,
  proximaJanela,
  tamanhoLegivel,
} from "@/lib/rotulos";
import {
  acaoAprovarSpec,
  acaoComentarTarefa,
  acaoEnviarAgentes,
  acaoExcluirAnexo,
  acaoMandarProducao,
  acaoMandarAtualizacao,
  acaoTirarDaAtualizacao,
  acaoGuardarTarefa,
  acaoTirarDaGuarda,
  acaoConfirmarProducao,
  acaoTestarProducao,
  acaoPedirAjuste,
  acaoTirarAgentes,
} from "@/app/app/actions";

const nomeAutor = (a: string) => NOMES_AGENTES[a] ?? a;
const ehAgente = (e: Evento) => e.autor in NOMES_AGENTES || e.tipo === "registro" || e.tipo === "tecnico";

// Como cada tipo aparece: mensagens viram cartão; envio, aprovação e retirada viram um marco curto.
const MENSAGEM: Record<string, { rotulo: string; cor: string }> = {
  registro: { rotulo: "Atualização", cor: "agente" },
  comentario: { rotulo: "Comentário", cor: "pessoa" },
  ajuste: { rotulo: "Pedido de ajuste / resposta", cor: "ajuste" },
};
const MARCO: Record<string, { frase: string; icone: string; cor: string; padrao: string }> = {
  envio: { frase: "enviou a tarefa para os agentes", icone: "📤", cor: "ok", padrao: "Enviada para os agentes" },
  aprovacao: { frase: "aprovou a spec", icone: "✅", cor: "done", padrao: "Spec aprovada" },
  retirada: { frase: "tirou a tarefa dos agentes", icone: "↩️", cor: "mute", padrao: "Tirada dos agentes" },
  producao: { frase: "testou na homologação e aprovou para produção", icone: "🚀", cor: "ok", padrao: "Testado na homologação. Vai na próxima atualização" },
  publicado: { frase: "conferiu em produção e concluiu", icone: "✅", cor: "done", padrao: "Conferido em produção. Tudo certo" },
};

// Mensagens longas e antigas dos agentes começam fechadas; a última fica sempre aberta.
const LONGA = 900;

function Ocultos({ id, voltar }: { id: number; voltar: string }) {
  return (
    <>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="_voltar" value={voltar} />
    </>
  );
}

/** Miniaturas das imagens e cartões dos PDFs. Com "remover", cada anexo ganha um botão de tirar. */
export function ListaAnexos({ anexos, remover }: { anexos: AnexoInfo[]; remover?: { id: number; voltar: string } }) {
  if (!anexos.length) return null;
  const imagens = anexos.filter((a) => a.tipo.startsWith("image/") && !/heic|heif/.test(a.tipo));
  const arquivos = anexos.filter((a) => !imagens.includes(a));
  const Tirar = ({ a }: { a: AnexoInfo }) =>
    remover ? (
      <form action={acaoExcluirAnexo} className="anexo-tirar">
        <Ocultos id={remover.id} voltar={remover.voltar} />
        <input type="hidden" name="anexo" value={a.id} />
        <button type="submit" title={`Tirar ${a.nome}`} aria-label={`Tirar ${a.nome}`}>
          ×
        </button>
      </form>
    ) : null;
  return (
    <div className="anexos">
      {imagens.length > 0 && (
        <ul className="anexos-imagens">
          {imagens.map((a) => (
            <li key={a.id}>
              <a href={`/app/anexos/${a.id}`} target="_blank" rel="noreferrer" title={a.nome}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/app/anexos/${a.id}`} alt={a.nome} loading="lazy" />
              </a>
              <span className="anexo-legenda">{a.nome}</span>
              <Tirar a={a} />
            </li>
          ))}
        </ul>
      )}
      {arquivos.length > 0 && (
        <ul className="anexos-arquivos">
          {arquivos.map((a) => (
            <li key={a.id}>
              <a href={`/app/anexos/${a.id}`} target="_blank" rel="noreferrer">
                <span className={`anexo-ico ${a.tipo === "application/pdf" ? "pdf" : "img"}`}>
                  {a.tipo === "application/pdf" ? "PDF" : (a.nome.split(".").pop() ?? "").toUpperCase()}
                </span>
                <span className="anexo-nome">
                  {a.nome}
                  <span className="small muted">{tamanhoLegivel(a.tamanho)} · abrir ↗</span>
                </span>
              </a>
              <Tirar a={a} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Trilha com as etapas do fluxo; a atual em destaque e as que dependem do Rafael marcadas. */
function Trilha({ t, specAprovada }: { t: Tarefa & { esperando_titulo?: string | null }; specAprovada: boolean }) {
  const atual = colunaDoFluxo(t, specAprovada);
  // Cada tarefa segue um caminho para produção: o lote (Próxima atualização) ou o urgente (PR só dela).
  const urgente = atual === "preparar" || atual === "publicar";
  const passos = FLUXO_AGENTES.filter((c) => (urgente ? c.chave !== "atualizacao" : c.chave !== "preparar" && c.chave !== "publicar"));
  const idx = passos.findIndex((c) => c.chave === atual);
  return (
    <ol className="trilha" aria-label="Etapas do time de agentes">
      {passos.map((c, i) => {
        const estado = atual === "producao" || i < idx ? "feita" : i === idx ? "atual" : "depois";
        return (
          <li key={c.chave} className={`passo ${estado}${c.humano ? " humano" : ""}`} aria-current={estado === "atual" ? "step" : undefined}>
            <span className="passo-bola">{estado === "feita" ? "✓" : c.humano ? "✋" : i + 1}</span>
            <span className="passo-nome">{c.nome}</span>
          </li>
        );
      })}
    </ol>
  );
}

const CHAMADA: Record<string, string> = {
  aguardando_ok: "A spec está pronta. Leia o histórico e, no final, aprove ou peça ajuste.",
  pronto_validar:
    "O PR para a homologação está pronto. Faça o merge do PR para a mudança subir na homologação e teste lá. Se estiver certo, use Aprovado.",
  em_homologacao:
    "A mudança já está na homologação. Confira o relatório do teste automático e os prints no histórico (ou teste você mesmo pelo roteiro). Se estiver certo, use Aprovado: ela sobe para produção junto com as outras na próxima atualização (terça ou sexta, 22h).",
  pronto_producao:
    "Urgente: o PR para produção está pronto, só com esta mudança. Abra e faça o merge. Depois do merge, a tarefa pede para você conferir em produção.",
  conferir_producao:
    "A mudança já está em produção. Confira no ady de verdade. Se estiver tudo certo, use Confirmar e concluir. Se algo deu errado, peça ajuste.",
  bloqueado: "Os agentes precisam de você. A pergunta está no fim do histórico; responda logo abaixo dela.",
};

// Teste automático em produção (14/12): o que o robô está fazendo ou achou.
const TESTE_PRODUCAO_TEXTO: Record<string, string> = {
  esperando: "⏳ Daqui a pouco um agente testa esta mudança no app de produção, com a conta de teste, só olhando (não publica, não anuncia, não cobra). O relatório e os prints aparecem no histórico.",
  testando: "🧪 Um agente está testando esta mudança no app de produção agora. O relatório e os prints aparecem no histórico.",
  passou: "✅ O teste automático em produção passou. Confira os prints no histórico e, se estiver certo, confirme.",
  falhou: "❌ O teste automático em produção achou problema. Veja o relatório no histórico. Se for grave, use Desfazer na tela Time; se não, peça ajuste.",
  nao_testou: "⚠️ O robô não conseguiu testar em produção desta vez (o motivo está no histórico). Confira você mesmo.",
};

function Decisao({ t, voltar }: { t: Tarefa; voltar: string }) {
  const bloqueado = t.etapa_agente === "bloqueado";
  return (
    <form className={`form-limpo decisao${bloqueado ? " travada" : ""}`}>
      <Ocultos id={t.id} voltar={voltar} />
      <div className="decisao-topo">
        <span className="decisao-mao" aria-hidden>
          ✋
        </span>
        <div>
          <h3>Sua vez</h3>
          <p className="small muted">{CHAMADA[t.etapa_agente!]}</p>
          {t.etapa_agente === "conferir_producao" && t.teste_producao && TESTE_PRODUCAO_TEXTO[t.teste_producao] && (
            <p className="small">{TESTE_PRODUCAO_TEXTO[t.teste_producao]}</p>
          )}
        </div>
      </div>
      {(t.etapa_agente === "pronto_validar" || t.etapa_agente === "pronto_producao") && t.link && (
        <div className="acoes">
          <a className="btn primario" href={t.link} target="_blank" rel="noreferrer">
            {t.etapa_agente === "pronto_producao" ? "Abrir o PR de produção ↗" : "Abrir o PR da homologação ↗"}
          </a>
        </div>
      )}
      <label>
        {bloqueado ? "Sua resposta" : "Comentário (obrigatório para pedir ajuste)"}
        <textarea name="texto" rows={3} maxLength={20000} />
      </label>
      <CampoAnexos rotulo="" compacto />
      <div className="acoes">
        {t.etapa_agente === "aguardando_ok" && (
          <button className="primario" type="submit" formAction={acaoAprovarSpec}>
            Aprovar spec
          </button>
        )}
        {t.etapa_agente === "conferir_producao" && (
          <button className="primario" type="submit" formAction={acaoConfirmarProducao}>
            ✅ Confirmar e concluir
          </button>
        )}
        {t.etapa_agente === "conferir_producao" && !["esperando", "testando"].includes(t.teste_producao ?? "") && (
          <button type="submit" formAction={acaoTestarProducao} title="Um agente testa esta mudança no app de produção, só olhando.">
            🧪 {t.teste_producao && t.teste_producao !== "pulado" ? "Testar em produção de novo" : "Testar em produção"}
          </button>
        )}
        {(t.etapa_agente === "em_homologacao" || t.etapa_agente === "pronto_validar") && (
          <>
            <button className="primario" type="submit" formAction={acaoMandarAtualizacao}>
              ✅ Aprovado, vai na próxima atualização
            </button>
            <button type="submit" formAction={acaoMandarProducao} title="Sobe agora, fora do lote. Use só para correção que não pode esperar.">
              🚨 Urgente: enviar agora
            </button>
          </>
        )}
        {t.etapa_agente === "em_homologacao" && (
          <button type="submit" formAction={acaoGuardarTarefa} title="Sai da sua vez e de qualquer atualização até as outras tarefas do objetivo chegarem à homologação.">
            🗄️ Guardar até o grupo ficar pronto
          </button>
        )}
        <button className={["aguardando_ok", "em_homologacao", "pronto_validar", "pronto_producao", "conferir_producao"].includes(t.etapa_agente!) ? "" : "primario"} type="submit" formAction={acaoPedirAjuste}>
          {bloqueado ? "Responder" : "Pedir ajuste"}
        </button>
      </div>
      {t.etapa_agente === "pronto_validar" && (
        <p className="small muted">
          Use Aprovado só depois do merge na homologação e do seu teste. Se o PR ainda não tiver entrado na homologação, o agente avisa e não abre nada.
        </p>
      )}
      {(t.etapa_agente === "em_homologacao" || t.etapa_agente === "pronto_validar") && (
        <p className="small muted">
          Cada subida para produção reinicia o app por alguns instantes. Por isso as tarefas aprovadas sobem juntas, à noite. Use Urgente só para correção que não pode esperar.
        </p>
      )}
    </form>
  );
}

/** Primeira linha útil do texto, para o resumo de uma mensagem fechada. */
function resumo(texto: string) {
  const b = blocos(texto)[0];
  if (!b) return "";
  const linha =
    b.tipo === "titulo" ? b.trechos : b.tipo === "paragrafo" ? b.linhas[0] : b.tipo === "lista" ? b.itens[0] : b.tipo === "citacao" ? b.linhas[0] : [];
  const s = linha.map((x) => x.texto).join("");
  return s.length > 140 ? `${s.slice(0, 140)}…` : s;
}

function Avatar({ e }: { e: Evento }) {
  const agente = ehAgente(e);
  return (
    <span className={`msg-avatar ${agente ? "agente" : "pessoa"}`} aria-hidden>
      {agente ? "🤖" : nomeAutor(e.autor).charAt(0).toUpperCase()}
    </span>
  );
}

function Item({ e, recolher }: { e: Evento; recolher: boolean }) {
  const quando = <time dateTime={e.criado_em} title={dataHoraBR(e.criado_em)}>{horaBR(e.criado_em)}</time>;

  if (e.tipo === "tecnico") {
    return (
      <li className="hist-item marco tecnico">
        <details>
          <summary>
            <span className="marco-ico" aria-hidden>
              🔧
            </span>
            <span>
              Detalhes técnicos de {nomeAutor(e.autor)} <span className="muted">(para os agentes)</span>
            </span>
            {quando}
          </summary>
          <div className="marco-texto">
            <TextoFormatado texto={e.texto} />
          </div>
        </details>
      </li>
    );
  }

  const marco = MARCO[e.tipo];
  if (marco) {
    const extra = e.texto && e.texto !== marco.padrao;
    return (
      <li className={`hist-item marco ${marco.cor}`}>
        <div className="marco-linha">
          <span className="marco-ico" aria-hidden>
            {marco.icone}
          </span>
          <span>
            <b>{nomeAutor(e.autor)}</b> {marco.frase}
          </span>
          {quando}
        </div>
        {(extra || e.anexos.length > 0) && (
          <div className="marco-texto">
            {extra && <TextoFormatado texto={e.texto} />}
            <ListaAnexos anexos={e.anexos} />
          </div>
        )}
      </li>
    );
  }

  const m = MENSAGEM[e.tipo] ?? { rotulo: e.tipo, cor: "pessoa" };
  const corpo = (
    <>
      {e.texto && <TextoFormatado texto={e.texto} />}
      <ListaAnexos anexos={e.anexos} />
    </>
  );
  return (
    <li className={`hist-item msg ${m.cor}`} id={`ev-${e.id}`}>
      <Avatar e={e} />
      <article className="msg-cartao">
        <header className="msg-topo">
          <b className="msg-autor">{nomeAutor(e.autor)}</b>
          <span className="msg-tipo">{m.rotulo}</span>
          {e.anexos.length > 0 && <span className="msg-clip">📎 {e.anexos.length}</span>}
          {quando}
        </header>
        {recolher ? (
          <details className="msg-recolhida">
            <summary>
              <span className="msg-resumo">{resumo(e.texto)}</span>
              <span className="msg-abrir">Ler mensagem completa</span>
            </summary>
            <div className="msg-corpo">{corpo}</div>
          </details>
        ) : (
          <div className="msg-corpo">{corpo}</div>
        )}
      </article>
    </li>
  );
}

function Historico({ eventos }: { eventos: Evento[] }) {
  const ultimoRegistro = eventos.findLastIndex((e) => e.tipo === "registro");
  const hoje = hojeSP();
  const itens: React.ReactNode[] = [];
  let dia = "";
  eventos.forEach((e, i) => {
    const d = hojeSP(new Date(e.criado_em));
    if (d !== dia) {
      dia = d;
      itens.push(
        <li key={`dia-${d}`} className="dia-sep">
          <span>{diaBR(e.criado_em, hoje)}</span>
        </li>,
      );
    }
    itens.push(<Item key={e.id} e={e} recolher={e.tipo === "registro" && i !== ultimoRegistro && e.texto.length > LONGA} />);
  });
  return <ol className="historico">{itens}</ol>;
}

export function AgentesTarefa({
  t,
  eventos,
  voltar,
  specAprovada,
}: {
  t: Tarefa & { esperando_titulo?: string | null };
  eventos: Evento[];
  voltar: string;
  specAprovada: boolean;
}) {
  const etapa = t.etapa_agente ? ETAPAS_AGENTE[t.etapa_agente] : null;
  const fechada = ["concluida", "cancelada"].includes(t.status);
  const suaVez = etapa?.vez === "rafael";
  const passouPeloTime = eventos.some((e) => e.tipo === "envio");
  const publicada = eventos.some((e) => e.tipo === "publicado");
  // Fora do time, com PR e sem confirmação de produção: pode ter ficado só na homologação.
  const podeIrParaProducao = !t.etapa_agente && t.status !== "cancelada" && !publicada && /^https:\/\/github\.com\/.+\/pull\/\d+/.test(t.link ?? "");
  const mensagens = eventos.filter((e) => e.tipo !== "tecnico").length;
  return (
    <>
      <section className={`form agentes-tarefa${suaVez ? " sua-vez" : ""}`}>
        <div className="cabecalho-bloco">
          <h2>Time de agentes</h2>
          {etapa ? (
            <div className="badges">
              <span className={`badge forte ${etapa.cor}`}>{etapa.nome}</span>
              {t.agente && <span className="small muted">com {nomeAutor(t.agente)}</span>}
            </div>
          ) : (
            <span className="badge mute">{publicada && t.status === "concluida" ? "Em produção" : t.status === "concluida" && passouPeloTime ? "Concluída" : "Fora do time"}</span>
          )}
        </div>

        {(etapa || (t.status === "concluida" && publicada)) && <Trilha t={t} specAprovada={specAprovada} />}

        {t.etapa_agente === "bloqueado" && (
          <div className="faixa-travada">
            <b>✋ Travada.</b> Os agentes pararam e precisam de uma resposta sua para continuar.
          </div>
        )}

        {podeIrParaProducao && (
          <form className="form-limpo">
            <Ocultos id={t.id} voltar={voltar} />
            <p className="small muted">
              Esta tarefa tem um PR, mas o painel não tem confirmação de que ela chegou à produção. Se a mudança já está na
              homologação e você testou, ela pode subir na próxima atualização, junto com as outras.
            </p>
            <div className="acoes">
              <button className="primario" type="submit" formAction={acaoMandarAtualizacao}>
                ✅ Aprovado, vai na próxima atualização
              </button>
              <button type="submit" formAction={acaoMandarProducao}>
                🚨 Urgente: enviar agora
              </button>
            </div>
          </form>
        )}

        {t.etapa_agente === "testando_hmg" && (
          <form className="form-limpo">
            <Ocultos id={t.id} voltar={voltar} />
            <p>
              🧪 A mudança já está na homologação. Um agente está testando lá, seguindo o roteiro, e vai anexar os prints no
              histórico. Você não precisa fazer nada agora: quando ele terminar, a tarefa pede a sua conferência.
            </p>
            <p className="small muted">Se você mesmo já testou, pode aprovar sem esperar.</p>
            <div className="acoes">
              <button type="submit" formAction={acaoMandarAtualizacao}>
                ✅ Já testei, vai na próxima atualização
              </button>
              <button type="submit" formAction={acaoMandarProducao}>
                🚨 Urgente: enviar agora
              </button>
            </div>
          </form>
        )}

        {t.etapa_agente === "na_atualizacao" && (
          <form className="form-limpo">
            <Ocultos id={t.id} voltar={voltar} />
            <p>
              🗓️ Aprovada. Sobe para produção junto com as outras na próxima atualização (
              {janelaBR(proximaJanela())}, depois que você aprovar o pacote na tela <a href="/app/time">Time</a>).
            </p>
            {t.fora_motivo && (
              <p className="muted">
                Ficou fora do último pacote: {t.fora_motivo} Sua aprovação continua valendo e ela tenta de novo sozinha no
                próximo pacote.
              </p>
            )}
            <div className="acoes">
              <button type="submit" formAction={acaoTirarDaAtualizacao}>
                Tirar da próxima atualização
              </button>
              <button type="submit" formAction={acaoGuardarTarefa}>
                🗄️ Guardar até o grupo ficar pronto
              </button>
              <button type="submit" formAction={acaoMandarProducao}>
                🚨 Urgente: enviar agora
              </button>
            </div>
          </form>
        )}

        {t.etapa_agente === "guardada" && (
          <form className="form-limpo">
            <Ocultos id={t.id} voltar={voltar} />
            <p>
              🗄️ Guardada. A mudança está na homologação, mas não entra em nenhuma atualização até você decidir. Use quando todas
              as tarefas do objetivo estiverem na homologação (a tela <a href="/app/time">Time</a> mostra o que ainda falta).
            </p>
            <div className="acoes">
              <button className="primario" type="submit" formAction={acaoTirarDaGuarda}>
                Voltar para testar
              </button>
              <button type="submit" formAction={acaoMandarAtualizacao}>
                ✅ Aprovado, vai na próxima atualização
              </button>
            </div>
          </form>
        )}

        {!t.etapa_agente && !fechada && (
          <form action={acaoEnviarAgentes} className="form-limpo">
            <Ocultos id={t.id} voltar={voltar} />
            <p className="small muted">
              Os agentes leem a descrição e os anexos, escrevem uma spec e esperam sua aprovação antes de programar. Precisa de descrição e prazo.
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
          <a className="btn primario ir-sua-vez" href="#sua-vez">
            ✋ {CHAMADA[t.etapa_agente!]} ↓
          </a>
        )}
      </section>

      <section className="form bloco-historico">
        <div className="cabecalho-bloco">
          <h2>Histórico</h2>
          {mensagens > 0 && (
            <span className="small muted">
              {mensagens} {mensagens === 1 ? "registro" : "registros"} · <a href="#sua-vez">ir para o fim ↓</a>
            </span>
          )}
        </div>
        {eventos.length === 0 ? <p className="small muted">Nada registrado ainda.</p> : <Historico eventos={eventos} />}

        <div id="sua-vez">
          {suaVez ? (
            <Decisao t={t} voltar={voltar} />
          ) : (
            <form action={acaoComentarTarefa} className="form-limpo comentar">
              <Ocultos id={t.id} voltar={voltar} />
              <label>
                Comentar
                <textarea name="texto" rows={2} maxLength={20000} placeholder="Escreva aqui. Para mostrar algo, anexe um print ou PDF." />
              </label>
              <CampoAnexos rotulo="" compacto />
              <div className="acoes">
                <button type="submit" className="primario">
                  Enviar comentário
                </button>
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

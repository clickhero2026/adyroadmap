// Conexão do WhatsApp e resumo automático para o grupo dos diretores (só admin).
import { AbasConfiguracoes } from "@/components/Nav";
import { exigirAdmin } from "@/lib/auth";
import { resumoRoadmap } from "@/lib/dados";
import { configDemandas, iaConfigurada, NOME_TIPO, ultimasDemandas } from "@/lib/demandas";
import { textoWhatsApp } from "@/lib/resumo";
import { dataBR, hojeSP, somarDias } from "@/lib/rotulos";
import { desdeProximo, estadoWhatsApp, proximoEnvio, ultimosEnvios } from "@/lib/whatsapp";
import { AtualizarSozinho } from "@/components/AtualizarSozinho";
import { BotaoCopiar } from "@/components/BotaoCopiar";
import { configReunioes, MAX_TENTATIVAS_RESUMO, scriptGoogle, textoReuniao, ultimasReunioes } from "@/lib/reunioes";
import {
  acaoDemandasSalvar,
  acaoReuniaoEnviar,
  acaoReunioesSalvar,
  acaoWhatsAppConectar,
  acaoWhatsAppDesconectar,
  acaoWhatsAppEnviar,
  acaoWhatsAppGrupos,
  acaoWhatsAppSalvar,
} from "../actions";

export const dynamic = "force-dynamic";

const NOME_STATUS = {
  desconectado: { nome: "Desconectado", cor: "mute" },
  aguardando_qr: { nome: "Aguardando leitura do QR", cor: "warn" },
  conectado: { nome: "Conectado", cor: "done" },
} as const;

export default async function WhatsApp({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  await exigirAdmin();
  const { erro, ok } = await searchParams;
  const hoje = hojeSP();
  const [e, envios, proximo, desde, dem, demandas, reu, reunioes] = await Promise.all([
    estadoWhatsApp(),
    ultimosEnvios(),
    proximoEnvio(),
    desdeProximo(),
    configDemandas(),
    ultimasDemandas(),
    configReunioes(),
    ultimasReunioes(),
  ]);
  const script = scriptGoogle(process.env.APP_URL || "https://roadmap.useady.com.br", reu.emails);
  const temIA = !!iaConfigurada();
  const previa = textoWhatsApp(await resumoRoadmap(desde), hoje);
  const st = NOME_STATUS[e.status] ?? NOME_STATUS.desconectado;

  return (
    <div className="wrap" style={{ maxWidth: 1000 }}>
      {e.status === "aguardando_qr" && <AtualizarSozinho />}
      <AbasConfiguracoes />
      <header className="cabecalho">
        <div>
          <h1>WhatsApp</h1>
          <p>
            Resumo do roadmap no grupo dos diretores a cada 3 dias úteis, recebimento de demandas por um grupo seu, que viram
            tarefas no quadro, e o resumo da semanal dos sócios no grupo deles.
          </p>
        </div>
      </header>
      {erro && <div className="erro">{erro}</div>}
      {ok && !erro && <div className="ok-msg">{ok}</div>}

      <section className="summary">
        <div className="cabecalho" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Conexão</h2>
          <span className={`badge ${st.cor}`}>{st.nome}</span>
        </div>

        {e.status === "desconectado" && (
          <>
            {e.erro && <div className="erro" style={{ marginBottom: 12 }}>{e.erro}</div>}
            <p className="muted" style={{ marginTop: 0 }}>
              O painel entra como um aparelho conectado ao seu WhatsApp, igual ao WhatsApp Web. Ele envia o resumo no grupo
              escolhido e, se você ligar, lê só o grupo de demandas. As outras conversas ficam de fora.
            </p>
            <form action={acaoWhatsAppConectar}>
              <button className="primario" type="submit">
                Conectar WhatsApp
              </button>
            </form>
          </>
        )}

        {e.status === "aguardando_qr" && (
          <div className="qr-bloco">
            {e.qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={e.qr} alt="QR code para conectar o WhatsApp" width={260} height={260} />
            ) : (
              <p className="muted">Gerando o QR code…</p>
            )}
            <ol>
              <li>Abra o WhatsApp no celular.</li>
              <li>
                Toque em <b>Configurações → Aparelhos conectados → Conectar um aparelho</b>.
              </li>
              <li>Aponte a câmera para este QR. A tela atualiza sozinha quando conectar.</li>
            </ol>
          </div>
        )}

        {e.status === "conectado" && (
          <>
            <p style={{ marginTop: 0 }}>
              Número conectado: <b>+{e.numero}</b>
            </p>
            <form action={acaoWhatsAppSalvar} className="form" style={{ padding: 0, border: 0 }}>
              <div className="linha">
                <label>
                  Grupo dos diretores
                  <select name="grupo_id" defaultValue={e.grupo_id ?? ""} required>
                    <option value="" disabled>
                      Escolha o grupo…
                    </option>
                    {e.grupos.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.nome}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Horário do envio
                  <select name="hora" defaultValue={e.hora}>
                    {Array.from({ length: 14 }, (_, i) => i + 7).map((h) => (
                      <option key={h} value={h}>
                        {h}h
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="check">
                <input type="checkbox" name="ativo" defaultChecked={e.ativo} /> Enviar automaticamente a cada 3 dias úteis
              </label>
              <div className="acoes">
                <button className="primario" type="submit">
                  Salvar
                </button>
              </div>
            </form>
            <div className="acoes" style={{ marginTop: 12 }}>
              <form action={acaoWhatsAppEnviar}>
                <button type="submit" disabled={!e.grupo_id}>
                  Enviar agora
                </button>
              </form>
              <form action={acaoWhatsAppGrupos}>
                <button type="submit">Atualizar lista de grupos</button>
              </form>
              <form action={acaoWhatsAppDesconectar}>
                <button type="submit" className="link">
                  Desconectar
                </button>
              </form>
            </div>
            <p className="small muted" style={{ marginBottom: 0 }}>
              {e.ativo && e.grupo_id && proximo
                ? `Próximo envio automático: ${dataBR(proximo)}, a partir das ${e.hora}h, no grupo ${e.grupo_nome}.`
                : "Envio automático desligado."}
            </p>
          </>
        )}
      </section>

      {e.status === "conectado" && (
        <section className="summary">
          <div className="cabecalho" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Demandas pelo WhatsApp</h2>
            <span className={`badge ${dem.ativo ? "done" : "mute"}`}>{dem.ativo ? "Ligado" : "Desligado"}</span>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            Mande um pedido (função nova, bug ou ajuste) no grupo escolhido, em texto, áudio ou print, em quantas mensagens
            precisar. O robô marca 👀, espera 7 minutos para juntar tudo (ou até alguém mandar <b>pronto</b>) e responde uma
            vez só com a tarefa montada. Quando você responder <b>ok</b>, ele cria no quadro já mandando para o time de
            agentes (os prints vão anexados). Para descartar, responda <b>cancelar</b>; para mudar algo, escreva o que mudar. Mande <b>ajuda</b> no
            grupo para ver as instruções.
          </p>
          {!temIA && (
            <div className="erro" style={{ marginBottom: 12 }}>
              A IA não está configurada, então o robô não consegue ler os pedidos. Coloque OPENROUTER_API_KEY nas variáveis
              do roadmap-web no Easypanel.
            </div>
          )}
          <form action={acaoDemandasSalvar} className="form" style={{ padding: 0, border: 0 }}>
            <div className="linha">
              <label>
                Grupo de demandas
                <select name="demandas_grupo_id" defaultValue={dem.grupo_id ?? ""}>
                  <option value="">Escolha o grupo…</option>
                  {e.grupos.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nome}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="small muted" style={{ margin: "0 0 8px" }}>
              Use um grupo só para isso, diferente do grupo dos diretores. O robô escolhe sozinho o objetivo de cada tarefa;
              se não souber, ele pergunta no grupo.
            </p>
            <label>
              Outros números que podem mandar demandas (um por linha, com DDD)
              <textarea name="demandas_numeros" rows={3} defaultValue={dem.numeros.join("\n")} placeholder="Ex.: 5511988887777 (deixe vazio se só você vai mandar)" />
            </label>
            <p className="small muted" style={{ margin: "0 0 8px" }}>
              Você (+{e.numero}) sempre pode. Mensagens de quem não está na lista são ignoradas.
            </p>
            <label className="check">
              <input type="checkbox" name="demandas_ativo" defaultChecked={dem.ativo} /> Receber demandas neste grupo
            </label>
            <div className="acoes">
              <button className="primario" type="submit">
                Salvar demandas
              </button>
            </div>
          </form>
          {demandas.length > 0 && (
            <>
              <h3>Últimos pedidos</h3>
              <ul className="checks">
                {demandas.map((d) => (
                  <li key={d.id}>
                    <span className={`badge ${d.status === "criada" ? "done" : d.status === "cancelada" ? "mute" : "warn"}`}>
                      {d.status === "criada" ? "Virou tarefa" : d.status === "cancelada" ? "Descartado" : "Esperando ok"}
                    </span>
                    <div>
                      {d.tarefa_id ? <a href={`/app/tarefas/${d.tarefa_id}`}>{d.proposta.titulo}</a> : d.proposta.titulo}
                      <div className="small muted">
                        {d.quando} · {d.autor} · {NOME_TIPO[d.proposta.tipo] ?? d.proposta.tipo}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {e.status === "conectado" && (
        <section className="summary">
          <div className="cabecalho" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Semanal dos sócios</h2>
            <span className={`badge ${reu.ativo ? "done" : "mute"}`}>{reu.ativo ? "Ligado" : "Desligado"}</span>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            Quando as Anotações do Gemini da reunião aparecem no seu Google Drive, o painel faz um resumo curto (principais
            pontos, decisões e próximos passos com o responsável) e manda no grupo dos sócios com o link do documento.
          </p>
          {!temIA && (
            <div className="erro" style={{ marginBottom: 12 }}>
              A IA não está configurada, então a mensagem vai só com o link. Coloque OPENROUTER_API_KEY nas variáveis do
              roadmap-web no Easypanel.
            </div>
          )}
          <form action={acaoReunioesSalvar} className="form" style={{ padding: 0, border: 0 }}>
            <div className="linha">
              <label>
                Grupo dos sócios
                <select name="reunioes_grupo_id" defaultValue={reu.grupo_id ?? ""}>
                  <option value="">Escolha o grupo…</option>
                  {e.grupos.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nome}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              E-mails dos sócios (um por linha)
              <textarea name="reunioes_emails" rows={3} defaultValue={reu.emails.join("\n")} placeholder="Os mesmos do convite do Meet" />
            </label>
            <p className="small muted" style={{ margin: "0 0 8px" }}>
              Só entram reuniões da sua Agenda em que os convidados são exatamente esses e-mails, com qualquer nome e em
              qualquer dia. Se mudar os e-mails, copie e instale o script de novo.
            </p>
            <label className="check">
              <input type="checkbox" name="reunioes_ativo" defaultChecked={reu.ativo} /> Mandar no grupo automaticamente
            </label>
            <div className="acoes">
              <button className="primario" type="submit">
                Salvar semanal
              </button>
            </div>
          </form>

          <h3>Ligar ao seu Google Drive (uma vez só)</h3>
          <ol className="small">
            <li>
              Abra <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com</a>{" "}
              com a conta do Google onde as reuniões ficam salvas (a mesma que agenda o Meet).
            </li>
            <li>Apague o que vier escrito, cole o script abaixo e clique no disquete para salvar.</li>
            <li>
              Lá em cima, escolha a função <b>instalar</b> e clique em <b>Executar</b>. O Google pede autorização: escolha sua
              conta, clique em <b>Avançado</b> e depois em <b>Acessar</b>.
            </li>
            <li>Pronto. A cada 15 minutos ele procura anotações novas; a reunião aparece na lista abaixo em até 15 minutos.</li>
          </ol>
          <div className="acoes" style={{ marginBottom: 8 }}>
            <BotaoCopiar texto={script} rotulo="Copiar script" />
          </div>
          <details>
            <summary className="small muted">Ver o script</summary>
            <pre className="whats" style={{ maxHeight: 260, overflow: "auto" }}>{script}</pre>
          </details>
          <p className="small muted">
            O script tem uma senha só deste painel. Não compartilhe; se vazar, troque o SESSION_SECRET no Easypanel e instale de
            novo.
          </p>

          <h3>Reuniões recebidas</h3>
          {!reunioes.length && <p className="muted" style={{ margin: 0 }}>Nenhuma ainda.</p>}
          <ul className="checks">
            {reunioes.map((r) => {
              const preparando = !r.resumo && r.tentativas_resumo < MAX_TENTATIVAS_RESUMO;
              const st =
                r.status === "enviada"
                  ? { nome: `Enviada ${r.enviada_em}`, cor: "done" }
                  : r.status === "falhou"
                    ? { nome: "Falhou", cor: "late" }
                    : r.status === "pendente"
                      ? { nome: preparando ? "Fazendo o resumo" : "Indo para o grupo", cor: "warn" }
                      : { nome: preparando ? "Fazendo o resumo" : "Não enviada", cor: "mute" };
              return (
                <li key={r.id}>
                  <span className={`badge ${st.cor}`}>{st.nome}</span>
                  <div style={{ flex: 1 }}>
                    <a href={r.link} target="_blank" rel="noreferrer">
                      {r.titulo}
                    </a>
                    <div className="small muted">Recebida {r.quando}</div>
                    {r.erro && <div className="small txt-late">{r.erro}</div>}
                    {!preparando && (
                      <details>
                        <summary className="small muted">Ver mensagem</summary>
                        <pre className="whats">{textoReuniao(r)}</pre>
                      </details>
                    )}
                  </div>
                  {r.status !== "pendente" && (
                    <form action={acaoReuniaoEnviar}>
                      <input type="hidden" name="id" value={r.id} />
                      <button type="submit" disabled={!reu.grupo_id}>
                        {r.status === "enviada" ? "Enviar de novo" : "Enviar no grupo"}
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="summary">
        <h2>Prévia da próxima mensagem</h2>
        <p className="small muted" style={{ marginTop: 0 }}>
          Concluídos desde {dataBR(somarDias(desde, 1))}. A mensagem é montada na hora do envio, então pode mudar até lá.
        </p>
        <pre className="whats">{previa}</pre>
      </section>

      <section className="summary">
        <h2>Últimos envios</h2>
        {!envios.length && <p className="muted" style={{ margin: 0 }}>Nenhum envio ainda.</p>}
        <ul className="checks">
          {envios.map((v) => (
            <li key={v.id}>
              <span className={`badge ${v.ok ? "done" : "late"}`}>{v.ok ? "Enviado" : "Falhou"}</span>
              <div>
                {v.enviado_em} · {v.manual ? "manual" : "automático"}
                {v.erro && <div className="small txt-late">{v.erro}</div>}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

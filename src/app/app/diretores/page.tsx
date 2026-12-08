// Visão dos diretores: como estão os objetivos, em blocos. Serve de pauta para a reunião de sexta.
// Regras de status (08/12): só o prazo e o ritmo do calendário mudam o status; tarefa parada vira aviso.
import Link from "next/link";
import { buscarSaude, listarObjetivos, listarTarefas, novidadesDaSemana, resumoRoadmap, type Objetivo, type Saude, type Tarefa } from "@/lib/dados";
import { exigirUsuario } from "@/lib/auth";
import { COR_SAUDE, STATUS_OBJETIVO, dataBR, diasEntre, diasUteisAtras, hojeSP, somarDias } from "@/lib/rotulos";
import { textoWhatsApp } from "@/lib/resumo";
import { BotaoCopiar } from "@/components/BotaoCopiar";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export default async function Diretores() {
  const hoje = hojeSP();
  const [objetivos, novidades, eu, saude, resumo, tarefas] = await Promise.all([
    listarObjetivos(),
    novidadesDaSemana(),
    exigirUsuario(),
    buscarSaude(),
    resumoRoadmap(diasUteisAtras(hoje, 3)),
    listarTarefas(),
  ]);
  const admin = eu.papel === "admin";
  const mes = hoje.slice(0, 7);
  const porPrazo = (a: Objetivo, b: Objetivo) => (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999") || a.prioridade.localeCompare(b.prioridade);
  // Em acompanhamento: começou ou tem prazo, e ainda não terminou (mesma conta da saúde).
  const ativos = objetivos.filter((o) => ["atrasado", "em_risco", "em_dia"].includes(o.status) && (o.fase === "em_andamento" || o.prazo));
  const atencao = ativos
    .filter((o) => o.status === "atrasado" || (o.status === "em_risco" && !o.falta_planejar))
    .sort((a, b) => Number(b.status === "atrasado") - Number(a.status === "atrasado") || porPrazo(a, b));
  const emDia = ativos.filter((o) => o.status === "em_dia" && !o.falta_planejar).sort(porPrazo);
  const planejar = ativos.filter((o) => o.status !== "atrasado" && o.falta_planejar).sort(porPrazo);
  const entreguesMes = objetivos.filter((o) => o.status === "entregue" && (o.entregue_em ?? "").startsWith(mes)).length;
  const abertas = tarefas.filter((t) => !["concluida", "cancelada"].includes(t.status));
  // Paradas: atrasadas primeiro (mais antigas antes), depois bloqueadas.
  const paradas = abertas
    .filter((t) => t.situacao === "atrasada" || t.status === "bloqueada")
    .sort((a, b) => Number(b.situacao === "atrasada") - Number(a.situacao === "atrasada") || (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999"));
  const idsParadas = new Set(paradas.map((t) => t.id));
  const porPrazoTarefa = (a: Tarefa, b: Tarefa) => (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999");
  const emTestes = abertas.filter((t) => t.status === "em_validacao" && !idsParadas.has(t.id)).sort(porPrazoTarefa);
  const fazendo = abertas.filter((t) => t.status === "fazendo" && !idsParadas.has(t.id)).sort(porPrazoTarefa);

  return (
    <div className="wrap">
      <header className="cabecalho">
        <div>
          <h1>Diretores</h1>
          <p>Como estão os objetivos do roadmap. O % sobe quando as tarefas são concluídas (tarefas grandes valem mais).</p>
        </div>
      </header>

      <PainelSaude s={saude} entreguesMes={entreguesMes} entreguesSemana={novidades.objetivos.length} mes={MESES[Number(mes.slice(5)) - 1]} />

      {atencao.length > 0 ? (
        <section className="summary bloco-dir bloco-atencao">
          <h2>
            Precisa de atenção <span className="contagem">{plural(atencao.length, "objetivo", "objetivos")}</span>
          </h2>
          <div className="lista-obj">
            {atencao.map((o) => (
              <LinhaObjetivo key={o.id} o={o} admin={admin} hoje={hoje} />
            ))}
          </div>
        </section>
      ) : (
        <section className="summary bloco-dir">
          <h2>Precisa de atenção</h2>
          <p className="muted" style={{ margin: 0 }}>Nenhum objetivo passou do prazo ou está abaixo do ritmo.</p>
        </section>
      )}

      {paradas.length > 0 && (
        <section className="summary bloco-dir">
          <h2>
            Tarefas paradas <span className="contagem">não mudam o status do objetivo, mas pedem ação</span>
          </h2>
          <ul className="checks linhas">
            {paradas.map((t) => (
              <li key={t.id}>
                {t.situacao === "atrasada" ? (
                  <span className="badge late">{rotuloAtraso(t, hoje)}</span>
                ) : (
                  <span className="badge warn">Bloqueada</span>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  {t.titulo}
                  <div className="small muted">
                    {t.objetivo_nome} · prazo {dataBR(t.prazo)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {emDia.length > 0 && (
        <section className="summary bloco-dir">
          <h2>
            Em dia <span className="contagem">{plural(emDia.length, "objetivo", "objetivos")} · a linha preta é onde o calendário diz que deveríamos estar hoje</span>
          </h2>
          <div className="lista-obj">
            {emDia.map((o) => (
              <LinhaObjetivo key={o.id} o={o} admin={admin} hoje={hoje} />
            ))}
          </div>
        </section>
      )}

      {planejar.length > 0 && (
        <section className="summary bloco-dir">
          <h2>
            Falta planejar <span className="contagem">sem prazo ou sem tarefas: não dá para medir</span>
          </h2>
          <ul className="checks linhas">
            {planejar.map((o) => (
              <li key={o.id}>
                <span className="badge mute">{!o.prazo && !o.tarefas_total ? "Sem prazo e sem tarefas" : !o.prazo ? "Sem prazo" : "Sem tarefas"}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <NomeObjetivo o={o} admin={admin} />
                  <div className="small muted">
                    {o.area_nome}
                    {o.prazo && ` · prazo ${dataBR(o.prazo)}`}
                    {o.tarefas_total > 0 && ` · ${o.tarefas_concluidas} de ${plural(o.tarefas_total, "tarefa feita", "tarefas feitas")}`}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="summary bloco-dir">
        <h2>
          Tarefas em andamento <span className="contagem">{plural(emTestes.length + fazendo.length, "tarefa", "tarefas")}</span>
        </h2>
        {!emTestes.length && !fazendo.length ? (
          <p className="muted" style={{ margin: 0 }}>
            Nenhuma tarefa em andamento agora.
          </p>
        ) : (
          <div className="grupos-andamento">
            <GrupoTarefas titulo={plural(emTestes.length, "em testes", "em testes")} status="em_validacao" tarefas={emTestes} />
            <GrupoTarefas titulo={plural(fazendo.length, "sendo feita", "sendo feitas")} status="fazendo" tarefas={fazendo} />
          </div>
        )}
      </section>

      <section className="summary semana">
        <h2>Na última semana</h2>
        {novidades.objetivos.length === 0 && novidades.tarefas.length === 0 && (
          <p className="muted" style={{ margin: 0 }}>
            Nada concluído nos últimos 7 dias.
          </p>
        )}
        {novidades.objetivos.length > 0 && (
          <ul className="checks entregas">
            {novidades.objetivos.map((o) => (
              <li key={o.nome}>
                <Check />
                <div>
                  <b>{o.nome}</b> <span className="selo-entregue">Entregue</span>
                  <div className="small muted">{dataBR(o.entregue_em)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {novidades.tarefas.length > 0 && (
          <>
            <h3 className="small muted" style={{ margin: "14px 0 6px" }}>
              {novidades.tarefas.length} {novidades.tarefas.length === 1 ? "tarefa concluída" : "tarefas concluídas"}
            </h3>
            <ul className="checks">
              {novidades.tarefas.map((t, i) => (
                <li key={i}>
                  <Check />
                  <div>
                    {t.titulo}
                    <div className="small muted">
                      {t.objetivo_nome} · {dataBR(t.concluida_em)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {admin && (
        <section className="summary">
          <div className="cabecalho" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Resumo para o WhatsApp</h2>
            <BotaoCopiar texto={textoWhatsApp(resumo, hoje)} />
          </div>
          <p className="small muted" style={{ marginTop: 0 }}>
            Concluídos nos últimos 3 dias úteis (desde {dataBR(somarDias(resumo.desde, 1))}). É a mensagem que irá para o grupo dos diretores.
          </p>
          <pre className="whats">{textoWhatsApp(resumo, hoje)}</pre>
        </section>
      )}
    </div>
  );
}

function NomeObjetivo({ o, admin }: { o: Objetivo; admin: boolean }) {
  return admin ? <Link href={`/app/objetivos/${o.id}`}>{o.nome}</Link> : <span style={{ fontWeight: 600 }}>{o.nome}</span>;
}

/** "Atrasada 1 dia", "Atrasada 3 dias". */
function rotuloAtraso(t: Tarefa, hoje: string) {
  const d = t.prazo ? -diasEntre(hoje, t.prazo) : 0;
  return d > 0 ? `Atrasada ${plural(d, "dia", "dias")}` : "Atrasada";
}

/** Feito x calendário em palavras: "43% feito · 7 pontos à frente do calendário (36%)". */
function textoRitmo(o: Objetivo) {
  const e = o.pct_esperado;
  if (e == null) return `${o.pct}% feito`;
  if (o.pct === e) return `${o.pct}% feito · no ritmo`;
  if (e >= 100 && o.pct < 100) return `${o.pct}% feito · o calendário pede 100% hoje`;
  const dif = Math.abs(o.pct - e);
  return `${o.pct}% feito · ${plural(dif, "ponto", "pontos")} ${o.pct > e ? "à frente do" : "atrás do"} calendário (${e}%)`;
}

function textoPrazo(o: Objetivo, hoje: string) {
  if (!o.prazo) return "sem prazo";
  const d = diasEntre(hoje, o.prazo);
  if (d === 0) return "vence hoje";
  if (d < 0) return `venceu há ${plural(-d, "dia", "dias")}`;
  if (o.inicio_previsto && o.inicio_previsto > hoje) return `começa em ${dataBR(o.inicio_previsto).slice(0, 5)}`;
  return `faltam ${plural(d, "dia", "dias")}`;
}

function LinhaObjetivo({ o, admin, hoje }: { o: Objetivo; admin: boolean; hoje: string }) {
  const s = STATUS_OBJETIVO[o.status];
  const avisos: { texto: string; forte?: boolean }[] = [];
  if (o.tarefas_depois_do_prazo > 0)
    avisos.push({
      texto: `${plural(o.tarefas_depois_do_prazo, "tarefa tem", "tarefas têm")} prazo depois do prazo do objetivo (${dataBR(o.prazo).slice(0, 5)}). Ajuste o prazo do objetivo.`,
    });
  if (o.tarefas_atrasadas > 0) avisos.push({ texto: plural(o.tarefas_atrasadas, "tarefa atrasada", "tarefas atrasadas"), forte: true });
  if (o.tarefas_bloqueadas > 0) avisos.push({ texto: plural(o.tarefas_bloqueadas, "tarefa bloqueada", "tarefas bloqueadas") });
  if (!o.tarefas_total) avisos.push({ texto: "Sem tarefas ainda" });
  const vencido = o.prazo != null && o.prazo <= hoje;
  return (
    <div className="item-obj">
      <div style={{ minWidth: 0 }}>
        <NomeObjetivo o={o} admin={admin} />
        <div className="small muted">
          {o.area_nome} · {o.prioridade}
          {o.tarefas_total > 0 && ` · ${o.tarefas_concluidas} de ${plural(o.tarefas_total, "tarefa feita", "tarefas feitas")}`}
        </div>
      </div>
      <div className="so-largo">
        <div className={`barra ${s.cor}`} title={textoRitmo(o)}>
          <span style={{ width: `${o.pct}%` }} />
          {o.pct_esperado != null && o.pct_esperado > 0 && <i style={{ left: `calc(${o.pct_esperado}% - 1px)` }} />}
        </div>
        <div className="small">{textoRitmo(o)}</div>
      </div>
      <div className="small so-largo">
        {o.prazo && <b>{dataBR(o.prazo)}</b>}
        <div className={vencido ? "txt-late" : "muted"}>{textoPrazo(o, hoje)}</div>
      </div>
      <div>
        <span className={`badge ${s.cor}`}>{s.nome}</span>
      </div>
      {avisos.length > 0 && (
        <div className="avisos-obj">
          {avisos.map((a) => (
            <span key={a.texto} className={`aviso-obj${a.forte ? " forte" : ""}`}>
              {a.texto}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Lista recolhida de tarefas em testes ou sendo feitas. */
function GrupoTarefas({ titulo, status, tarefas }: { titulo: string; status: string; tarefas: Tarefa[] }) {
  if (!tarefas.length) return null;
  return (
    <details className="grupo-tarefas">
      <summary>
        <IconeAndamento status={status} /> {titulo}
      </summary>
      <ul className="checks">
        {tarefas.map((t) => (
          <li key={t.id}>
            <div style={{ flex: 1, minWidth: 0 }}>
              {t.titulo}
              <div className="small muted">
                {t.objetivo_nome} · prazo {dataBR(t.prazo)}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Círculo azul com seta (fazendo), roxo-acinzentado com frasco (testes) ou âmbar com pausa (bloqueada). */
function IconeAndamento({ status }: { status: string }) {
  return (
    <svg className={`check-ico andamento-${status}`} width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="10" />
      {status === "bloqueada" ? (
        <path d="M8 6.5v7M12 6.5v7" fill="none" strokeWidth="2" strokeLinecap="round" />
      ) : status === "em_validacao" ? (
        <path d="M8.3 5.5h3.4M9 5.5v3.6l-3 5a.8.8 0 00.7 1.2h6.6a.8.8 0 00.7-1.2l-3-5V5.5" fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M8 6.3l5 3.7-5 3.7z" fill="#fff" strokeWidth="1" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function Check() {
  return (
    <svg className="check-ico" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="10" />
      <path d="M5.5 10.3l3 3 6-6.3" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Saúde geral: selo com cor e frase, e quatro números em blocos. */
function PainelSaude({ s, entreguesMes, entreguesSemana, mes }: { s: Saude; entreguesMes: number; entreguesSemana: number; mes: string }) {
  const cor = COR_SAUDE[s.cor];
  const frase =
    s.atrasados > 0
      ? `${plural(s.atrasados, "objetivo passou", "objetivos passaram")} do prazo${s.em_risco ? ` e ${s.em_risco} ${s.em_risco === 1 ? "está" : "estão"} em risco` : ""}.`
      : s.em_risco > 0
        ? `${plural(s.em_risco, "objetivo em risco", "objetivos em risco")}. Nenhum objetivo passou do prazo.`
        : "Todos os objetivos estão no ritmo do calendário.";
  const segmentos = [
    ["ok", s.em_dia],
    ["warn", s.em_risco],
    ["late", s.atrasados],
  ] as const;
  const paradas = s.tarefas_atrasadas + s.tarefas_bloqueadas;
  return (
    <section className={`summary saude saude-${s.cor}`} aria-label="Saúde do roadmap">
      <div className="saude-selo">
        <span className="saude-luz" aria-hidden="true" />
        <div>
          <div className="saude-nome">{cor.nome}</div>
          <div className="muted">{frase}</div>
        </div>
      </div>
      <div className="saude-blocos">
        <div className="saude-bloco">
          <div className="n">{s.pct}%</div>
          <div className="l">
            do roadmap feito
            <br />
            {s.tarefas_concluidas} de {s.tarefas} tarefas
          </div>
          <div className="barra alta" title={`${s.pct}% feito`}>
            <span style={{ width: `${s.pct}%` }} />
          </div>
        </div>
        <div className="saude-bloco">
          <div className="n txt-ok">
            {s.em_dia} <small className="muted">de {s.medidos}</small>
          </div>
          <div className="l">
            objetivos em dia
            <br />
            entre os que têm prazo e tarefas
          </div>
          {s.medidos > 0 && (
            <div className="bar fina" role="img" aria-label={`${s.em_dia} em dia, ${s.em_risco} em risco, ${s.atrasados} atrasados`}>
              {segmentos.map(([k, n]) => (n ? <span key={k} className={`b-${k}`} style={{ flex: n }} /> : null))}
            </div>
          )}
          <div className="small muted">
            {s.em_dia} em dia · {s.em_risco} em risco · {s.atrasados} {s.atrasados === 1 ? "atrasado" : "atrasados"}
            {s.a_planejar > 0 && ` · ${s.a_planejar} falta planejar`}
          </div>
        </div>
        <div className="saude-bloco">
          <div className={`n${paradas ? " txt-warn" : ""}`}>{paradas}</div>
          <div className="l">
            {paradas === 1 ? "tarefa parada" : "tarefas paradas"}
            <br />
            {plural(s.tarefas_atrasadas, "atrasada", "atrasadas")} · {plural(s.tarefas_bloqueadas, "bloqueada", "bloqueadas")}
          </div>
        </div>
        <div className="saude-bloco">
          <div className="n txt-done">{entreguesMes}</div>
          <div className="l">
            {entreguesMes === 1 ? "objetivo entregue" : "objetivos entregues"} em {mes}
            <br />
            {entreguesSemana} na última semana
          </div>
        </div>
      </div>
    </section>
  );
}

"use client";
import { useEffect, useState } from "react";
import { acaoDesfazerOkr } from "@/app/app/okrs/actions";
import type { AreaOkr, DadosOkr, ObjetivoOkr, ResultadoOkr } from "@/lib/okr";
import { BASE_OKR, NOME_STATUS_OKR, PRIORIDADES_OKR, mesCurto, mesesDoPlano, reais, trimestreDe } from "@/lib/okrRotulos";
import { dataBR, dataHoraBR, diasEntre } from "@/lib/rotulos";
import { GraficoMrr } from "./GraficoMrr";
import { type AbrirOkr, JanelaOkr } from "./JanelaOkr";

const ABAS = [["metas", "Metas"], ["plano", "Plano de ação"], ["base", "Base estratégica"], ["historico", "Histórico"]] as const;
type Aba = (typeof ABAS)[number][0];
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

const Barra = ({ pct }: { pct: number }) => <span className="okr-barra"><i style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></span>;
const Status = ({ s }: { s: string }) => <span className={`okr-status ${s}`}>{NOME_STATUS_OKR[s]}</span>;
const Carimbo = ({ x }: { x: { atualizado_em: string | null; atualizado_por: string | null } }) => (
  x.atualizado_em && <p className="small muted">Atualizado em {dataHoraBR(x.atualizado_em)} por {x.atualizado_por}</p>
);

export function PainelOkr({ dados, hoje }: { dados: DadosOkr; hoje: string }) {
  const { plano, areas, objetivos, resultados, acoes, mrr, textos, historico } = dados;
  const [aba, setAba] = useState<Aba>("metas");
  const [pessoa, setPessoa] = useState("");
  const [abertas, setAbertas] = useState<number[]>([]);
  const [areaAcao, setAreaAcao] = useState<number | null>(null);
  const [janela, setJanela] = useState<AbrirOkr | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; historico: number | null } | null>(null);
  const [trimestre, setTrimestre] = useState(() => trimestreDe(hoje, plano.ano));

  useEffect(() => {
    const ler = () => {
      const h = location.hash.slice(1);
      setAba(ABAS.find(([k]) => k === h)?.[0] ?? "metas");
    };
    ler();
    addEventListener("hashchange", ler);
    return () => removeEventListener("hashchange", ler);
  }, []);
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 9000);
    return () => clearTimeout(t);
  }, [aviso]);

  async function desfazer(id: number) {
    setAviso(null);
    try {
      const r = await acaoDesfazerOkr(id);
      setAviso({ texto: r.erro ?? "Mudança desfeita.", historico: null });
    } catch {
      setAviso({ texto: "Não consegui desfazer. Tente de novo.", historico: null });
    }
  }

  const meses = mesesDoPlano(plano.ano);
  const ultimo = mrr.at(-1);
  const mesAtual = meses.includes(hoje.slice(0, 7)) ? hoje.slice(0, 7) : meses[12];
  const faltam = diasEntre(hoje, plano.meta_prazo);
  const registrar = (mes = mesAtual) => setJanela({ tipo: "mrr", novo: { mes } });
  const deArea = (id: number) => objetivos.filter((o) => o.area_id === id);

  return (
    <div className="okr">
      <header className="okr-topo">
        <div className="okr-dentro">
          <h1>{plano.nome}</h1>
          <div className="okr-mrr">
            <div className="okr-agora">
              <p>{ultimo ? `MRR em ${mesCurto(ultimo.mes)}` : "MRR de hoje"}</p>
              <strong className={ultimo ? "" : "vazio"}>{ultimo ? reais(ultimo.valor) : "Sem registro"}</strong>
              {ultimo && <Barra pct={(ultimo.valor / plano.meta_valor) * 100} />}
              <p>
                {ultimo && `${Math.round((ultimo.valor / plano.meta_valor) * 100)}% da meta. `}
                {faltam > 0 ? (faltam === 1 ? "Falta 1 dia" : `Faltam ${faltam} dias`) : "Prazo encerrado"}
                {plano.meta_clientes ? ` para chegar a ${plano.meta_clientes} clientes${plano.meta_ticket ? ` de ${reais(plano.meta_ticket)}` : ""}` : ""}.
              </p>
              <div className="acoes">
                <button type="button" className="destaque" onClick={() => registrar()}>Registrar MRR</button>
                <button type="button" className="link" onClick={() => setJanela({ tipo: "meta" })}>Mudar a meta</button>
              </div>
            </div>
            <div>
              <div className="okr-tri" role="group" aria-label="Trimestre em foco">
                {[1, 2, 3, 4].map((n) => <button type="button" key={n} aria-pressed={n === trimestre} onClick={() => setTrimestre(n)}>{n}º tri</button>)}
              </div>
              <GraficoMrr plano={plano} mrr={mrr} trimestre={trimestre} aoEscolherMes={registrar} />
              <p className="okr-legenda"><span>MRR registrado</span><span>Caminho em linha reta até a meta</span></p>
            </div>
          </div>
          <nav aria-label="Partes do planejamento">
            {ABAS.map(([k, n]) => <a key={k} href={`#${k}`} aria-current={aba === k ? "page" : undefined}>{n}</a>)}
          </nav>
        </div>
      </header>

      <div className="wrap">
        {aba === "metas" && (
          <>
            <div className="okr-linha">
              <h2>{plano.andamento === null ? "Andamento por área" : `${plano.andamento}% concluído`}</h2>
              <Filtro valor={pessoa} opcoes={[["", "Todos"], ...plano.pessoas.map((p): [string, string] => [p, p])]} mudar={setPessoa} />
            </div>
            <div className="okr-areas">
              {areas
                .filter((a) => !pessoa || a.responsavel === pessoa || resultados.some((r) => r.area_id === a.id && r.responsavel === pessoa))
                .map((a) => (
                  <Area key={a.id} area={a} objetivos={deArea(a.id)} resultados={resultados} aberta={abertas.includes(a.id)} abrir={setJanela}
                    alternar={(sim) => setAbertas((l) => (sim ? [...new Set([...l, a.id])] : l.filter((x) => x !== a.id)))} />
                ))}
            </div>
            <p className="small muted">O andamento é a média dos resultados-chave. O que falta definir não entra na conta.</p>
          </>
        )}

        {aba === "plano" && (
          <>
            <div className="okr-linha">
              <h2>Plano de ação</h2>
              <button type="button" className="destaque" onClick={() => setJanela({ tipo: "acao", novo: { area_id: areaAcao ?? areas[0]?.id } })}>Registrar ação</button>
            </div>
            <Filtro valor={areaAcao} opcoes={[[null, "Todas"], ...areas.map((a): [number, string] => [a.id, a.nome])]} mudar={setAreaAcao} />
            {acoes.filter((a) => !areaAcao || a.area_id === areaAcao).map((a) => (
              <article className="card" key={a.id}>
                <div className="okr-linha">
                  <h4>{a.texto}</h4>
                  <Status s={a.status} />
                  <button type="button" onClick={() => setJanela({ tipo: "acao", id: a.id })}>Atualizar</button>
                </div>
                <p>{areas.find((x) => x.id === a.area_id)?.nome ?? "Sem área"}{a.resultado_id ? ` · ${resultados.find((r) => r.id === a.resultado_id)?.texto ?? ""}` : ""}</p>
                <dl>
                  {([["Quem", a.quem.join(", ")], ["Prioridade", PRIORIDADES_OKR[a.prioridade ?? 0]], ["Mês", mesCurto(a.mes)], ["Frequência", a.frequencia], ["Por quê", a.porque], ["Como", a.como], ["Quanto", a.quanto]] as const)
                    .filter(([, x]) => x).map(([n, x]) => <div key={n}><dt>{n}</dt><dd>{x}</dd></div>)}
                </dl>
                <Carimbo x={a} />
              </article>
            ))}
            {!acoes.some((a) => !areaAcao || a.area_id === areaAcao) && (
              <p className="muted">Nenhuma ação registrada{areaAcao ? " nesta área" : ""}. Registre o que será feito, quem faz e em que mês.</p>
            )}
          </>
        )}

        {aba === "base" && BASE_OKR.map(([titulo, itens]) => (
          <section key={titulo}>
            <h2 className="secao">{titulo}</h2>
            <div className="okr-cartoes">
              {itens.map(([chave, nome, pergunta]) => {
                const t = textos.find((x) => x.chave === chave && x.texto);
                return (
                  <div className="card" key={chave}>
                    <h4>{nome}</h4>
                    <p className={t ? "escrito" : ""}>{t?.texto ?? (pergunta || "Falta preencher")}</p>
                    {t && <Carimbo x={t} />}
                    <button type="button" className="link" onClick={() => setJanela({ tipo: "texto", novo: { chave } })}>{t ? "Editar" : "Preencher"} <span className="so-leitor">{nome}</span></button>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        {aba === "historico" && (
          <>
            <h2>Histórico de mudanças</h2>
            <ul className="okr-historico">
              {historico.map((h) => (
                <li key={h.id}>
                  <p><strong>{h.autor}</strong> {h.acao === "desfez" ? "desfez a mudança:" : h.acao} {h.nome}</p>
                  {h.mudancas.map((m, i) => <p className="small" key={i}>{m.campo}: {m.de && `${m.de} → `}{m.para || "vazio"}</p>)}
                  <p className="small muted">{dataHoraBR(h.em)}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {janela && (
        <JanelaOkr key={JSON.stringify(janela)} abrir={janela} dados={dados} aoFechar={() => setJanela(null)}
          aoSalvar={(h) => { setJanela(null); setAviso({ texto: h ? "Salvo." : "Nada mudou.", historico: h }); }} />
      )}
      {aviso && (
        <div className="okr-aviso" role="status">
          {aviso.texto}
          {aviso.historico && <button type="button" onClick={() => desfazer(aviso.historico!)}>Desfazer</button>}
        </div>
      )}
    </div>
  );
}

function Filtro<T extends string | number | null>({ valor, opcoes, mudar }: { valor: T; opcoes: [T, string][]; mudar: (v: T) => void }) {
  return (
    <div className="okr-filtro">
      {opcoes.map(([k, n]) => <button type="button" key={String(k)} aria-pressed={k === valor} onClick={() => mudar(k)}>{n}</button>)}
    </div>
  );
}

function Area({ area: a, objetivos, resultados, aberta, alternar, abrir }: {
  area: AreaOkr; objetivos: ObjetivoOkr[]; resultados: ResultadoOkr[]; aberta: boolean; alternar: (sim: boolean) => void; abrir: (j: AbrirOkr) => void;
}) {
  const semMedir = objetivos.filter((o) => !o.medidos).length;
  const total = semMedir + a.sem_prazo + a.sem_proximo;
  const falta = [
    semMedir > 0 && `resultado-chave em ${plural(semMedir, "objetivo", "objetivos")}`,
    a.sem_prazo > 0 && `prazo em ${a.sem_prazo}`,
    a.sem_proximo > 0 && `próximo passo em ${a.sem_proximo}`,
  ];
  return (
    <details id={`okr-area-${a.id}`} open={aberta} onToggle={(e) => alternar(e.currentTarget.open)}>
      <summary>
        <div>
          <h3>{a.nome}</h3>
          <p className="small muted">{a.responsavel}</p>
        </div>
        <span className="okr-selo">{total > 0 && <span className="okr-falta">{total} a preencher</span>}</span>
        {a.andamento !== null && <><Barra pct={a.andamento} /><strong>{a.andamento}%</strong></>}
      </summary>
      {total > 0 && <p className="okr-atencao">Falta preencher: {falta.filter(Boolean).join(", ")}.</p>}
      {objetivos.map((o) => (
        <section className="okr-objetivo" key={o.id}>
          <h4>{o.texto}</h4>
          {o.prazo && <p className="small muted">Até {dataBR(o.prazo)}</p>}
          {resultados.filter((r) => r.objetivo_id === o.id).map((r) => (
            <div className="okr-resultado" key={r.id}>
              <div>
                <p>{r.texto}</p>
                {!r.lembrete && (r.proximo || r.prazo || r.responsavel) && (
                  <p className="small muted">
                    {[r.proximo && `Próximo passo: ${r.proximo}`, r.prazo && !r.atrasado && `Até ${dataBR(r.prazo)}`, r.responsavel].filter(Boolean).join(" · ")}
                    {r.atrasado && <span className="okr-atencao"> Atrasado desde {dataBR(r.prazo)}</span>}
                  </p>
                )}
                <Carimbo x={r} />
              </div>
              <div>
                {r.lembrete ? <span className="okr-falta">Falta definir</span>
                  : r.status === "nao_comecou" && !r.pct ? <Status s={r.status} />
                  : <><div className="okr-pct"><Status s={r.status} /><strong>{r.pct}%</strong></div><Barra pct={r.pct} /></>}
              </div>
              <button type="button" onClick={() => abrir({ tipo: "resultado", id: r.id })}>{r.lembrete ? "Definir" : "Atualizar"}<span className="so-leitor"> {r.texto}</span></button>
            </div>
          ))}
          <div className="acoes">
            <button type="button" className="link" onClick={() => abrir({ tipo: "resultado", novo: { objetivo_id: o.id } })}>Novo resultado-chave</button>
            <button type="button" className="link" onClick={() => abrir({ tipo: "objetivo", id: o.id })}>Editar objetivo</button>
          </div>
        </section>
      ))}
      <button type="button" onClick={() => abrir({ tipo: "objetivo", novo: { area_id: a.id } })}>Novo objetivo</button>
    </details>
  );
}

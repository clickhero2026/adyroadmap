"use client";
// MRR com foco no trimestre: os três meses ocupam o gráfico inteiro, com escala própria.
import { useEffect, useRef, useState } from "react";
import type { MrrOkr, PlanoOkr } from "@/lib/okr";
import { caminho, mesCurto, mesDaMeta, mesesDoPlano, reais, reaisCurto } from "@/lib/okrRotulos";

const ALTURA = 310, BASE = 30;

export function GraficoMrr({ plano, mrr, trimestre, aoEscolherMes }: { plano: PlanoOkr; mrr: MrrOkr[]; trimestre: number; aoEscolherMes: (mes: string) => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(700);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width)));
    if (caixa.current) ro.observe(caixa.current);
    return () => ro.disconnect();
  }, []);
  const meses = mesesDoPlano(plano.ano);
  const real = (i: number) => mrr.find((r) => r.mes === meses[i])?.valor ?? null;
  const inicio = real(0) ?? 0;
  const foco = [trimestre * 3 - 2, trimestre * 3 - 1, trimestre * 3];
  const alvo = mesDaMeta(plano);
  const temMeta = foco.includes(alvo), leque = foco[2] > alvo;
  const topo = leque ? 30 : temMeta ? 18 : 26;
  const selo = `Meta ${reaisCurto(plano.meta_valor)}`;
  const max = Math.max(1, ...foco.flatMap((i) => [real(i) ?? 0, caminho(plano, inicio, i, leque ? "otimista" : "realista")]), temMeta ? plano.meta_valor : 0);
  const Y = (v: number) => ALTURA - BASE - ((ALTURA - BASE - topo) * v) / max;
  const chao = ALTURA - BASE, cw = w / 3, bw = Math.min(cw * (w < 520 ? 0.8 : 0.7), 190);
  return (
    <div ref={caixa}>
      <svg width={w} height={ALTURA} role="img" aria-label="MRR de cada mês do trimestre, comparado com o caminho até a meta">
        <line x1={0} x2={w} y1={chao} y2={chao} stroke="#fff" strokeOpacity={0.5} />
        {temMeta && (
          <>
            <line x1={0} x2={w} y1={Y(plano.meta_valor)} y2={Y(plano.meta_valor)} stroke="#ef8a1d" strokeWidth={3} />
            <rect x={0} y={Y(plano.meta_valor) - 15} width={selo.length * 9.6 + 22} height={30} rx={15} fill="#ef8a1d" />
            <text x={(selo.length * 9.6 + 22) / 2} y={Y(plano.meta_valor) + 6} textAnchor="middle" className="forte escuro">{selo}</text>
          </>
        )}
        {foco.map((i, n) => {
          const x = cw * n + cw / 2, v = real(i), p = caminho(plano, inicio, i), dentro = !leque && chao - Y(p) > 54;
          const cheiaAlta = v !== null && chao - Y(v) > 34;
          return (
            <g key={i} className="mes" onClick={() => aoEscolherMes(meses[i])}>
              <title>{`${mesCurto(meses[i])}: ${v === null ? "sem registro" : `${reais(v)} registrados`}; caminho até a meta ${reais(Math.round(p))}`}</title>
              <rect x={cw * n} y={0} width={cw} height={ALTURA} fill="transparent" />
              <rect x={x - bw / 2} y={Y(p)} width={bw} height={Math.max(0, chao - Y(p))} rx={6} fill="#fff" fillOpacity={0.2} stroke="#fff" strokeOpacity={0.55} strokeDasharray="5 5" />
              {v !== null && <rect x={x - bw * 0.36} y={Y(v)} width={bw * 0.72} height={Math.max(2, chao - Y(v))} rx={6} fill="#8fe6b6" />}
              {leque && (["otimista", "pessimista"] as const).map((c) => {
                const y = Y(caminho(plano, inicio, i, c));
                return (
                  <g key={c}>
                    <line x1={x - bw / 2} x2={x + bw / 2} y1={y} y2={y} stroke="#fff" strokeWidth={2} />
                    {n === 2 && (
                      <text x={x} y={c === "otimista" ? y - 9 : y + 19} textAnchor="middle">
                        {w < 520 ? "" : c === "otimista" ? "Otimista " : "Pessimista "}{reaisCurto(caminho(plano, inicio, i, c))}
                      </text>
                    )}
                  </g>
                );
              })}
              {v !== null ? (
                <text x={x} y={cheiaAlta ? Y(v) + 24 : Y(v) - 9} textAnchor="middle" className={cheiaAlta ? "forte escuro" : "forte"}>{reaisCurto(v)}</text>
              ) : (
                !(temMeta && i === alvo) && <text x={x} y={dentro ? Y(p) + 24 : Y(p) - 9} textAnchor="middle">{reaisCurto(p)}</text>
              )}
              <text x={x} y={ALTURA - 7} textAnchor="middle" className="forte">{mesCurto(meses[i])}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

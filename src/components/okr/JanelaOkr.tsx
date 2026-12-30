"use client";
// Janela única para atualizar meta, objetivo, resultado-chave, ação, MRR do mês e textos da base.
import { type FormEvent, useEffect, useRef, useState } from "react";
import { acaoRetirarOkr, acaoSalvarOkr } from "@/app/app/okrs/actions";
import type { DadosOkr, TipoOkr } from "@/lib/okr";
import { FREQUENCIAS_OKR, NOME_TEXTO_OKR, PRIORIDADES_OKR, STATUS_OKR, mesCurto, mesesDoPlano } from "@/lib/okrRotulos";

/** O que abrir: `id` edita; sem `id`, cria com os valores de `novo`. */
export type AbrirOkr = { tipo: TipoOkr; id?: number; novo?: Record<string, unknown> };
type Opcao = [string | number, string];
type Campo = { k: string; nome: string; tipo: "area" | "texto" | "data" | "faixa" | "escolha" | "varios" | "numero"; opcoes?: Opcao[]; dica?: string; mais?: boolean };

const status: Campo = { k: "status", nome: "Status", tipo: "escolha", opcoes: STATUS_OKR.map(([k, n]) => [k, n]) };
const BR = (v: unknown) => (typeof v === "number" ? v.toLocaleString("pt-BR") : (v as string) ?? "");

function camposDe(tipo: TipoOkr, d: DadosOkr, criando: boolean): Campo[] {
  const pessoas: Opcao[] = d.plano.pessoas.map((p) => [p, p]);
  const meses: Opcao[] = mesesDoPlano(d.plano.ano).map((m) => [m, mesCurto(m)]);
  switch (tipo) {
    case "meta":
      return [
        { k: "meta_valor", nome: "Meta em reais", tipo: "numero", dica: "O texto dos objetivos não muda junto: ajuste em Editar objetivo" },
        { k: "meta_prazo", nome: "Prazo", tipo: "data" },
        { k: "meta_clientes", nome: "Clientes ativos necessários", tipo: "numero" },
        { k: "meta_ticket", nome: "Valor médio por cliente", tipo: "numero" },
        { k: "pessimista", nome: "Dezembro, pessimista", tipo: "numero" },
        { k: "realista", nome: "Dezembro, realista", tipo: "numero" },
        { k: "otimista", nome: "Dezembro, otimista", tipo: "numero" },
      ];
    case "objetivo":
      return [{ k: "texto", nome: "Objetivo", tipo: "area" }, { k: "prazo", nome: "Prazo", tipo: "data" }];
    case "resultado": {
      const oque: Campo[] = [
        { k: "texto", nome: "Resultado-chave", tipo: "area", dica: "O que precisa acontecer, de um jeito que dê para medir", mais: !criando },
        { k: "prazo", nome: "Prazo", tipo: "data", mais: !criando },
        { k: "responsavel", nome: "Responsável", tipo: "escolha", opcoes: [["", "O mesmo da área"], ...pessoas], mais: !criando },
      ];
      const andamento: Campo[] = [{ k: "pct", nome: "Quanto já foi feito", tipo: "faixa" }, status, { k: "proximo", nome: "Próximo passo", tipo: "texto" }];
      return criando ? [...oque, ...andamento] : [...andamento, ...oque];
    }
    case "acao":
      return [
        { k: "texto", nome: "O que será feito?", tipo: "area" },
        { k: "area_id", nome: "Área", tipo: "escolha", opcoes: [["", "Sem área"], ...d.areas.map((a): Opcao => [a.id, a.nome])] },
        { k: "quem", nome: "Quem?", tipo: "varios", opcoes: pessoas },
        status,
        { k: "prioridade", nome: "Prioridade", tipo: "escolha", opcoes: [["", "Escolha"], ...[1, 2, 3].map((n): Opcao => [n, PRIORIDADES_OKR[n]])] },
        { k: "mes", nome: "Mês", tipo: "escolha", opcoes: [["", "Escolha"], ...meses] },
        { k: "resultado_id", nome: "Resultado-chave ligado", tipo: "escolha", opcoes: [["", "Nenhum"], ...d.resultados.map((r): Opcao => [r.id, `${d.areas.find((a) => a.id === r.area_id)?.nome}: ${r.texto}`])], mais: true },
        { k: "frequencia", nome: "Frequência", tipo: "escolha", opcoes: [["", "Escolha"], ...FREQUENCIAS_OKR.map((f): Opcao => [f, f])], mais: true },
        { k: "porque", nome: "Por quê?", tipo: "area", mais: true },
        { k: "como", nome: "Como?", tipo: "area", mais: true },
        { k: "quanto", nome: "Quanto custa?", tipo: "texto", mais: true },
      ];
    case "mrr":
      return [
        { k: "mes", nome: "Mês", tipo: "escolha", opcoes: meses },
        { k: "valor", nome: "MRR em reais", tipo: "numero", dica: "A soma do que os clientes pagam todo mês" },
        { k: "clientes", nome: "Clientes ativos", tipo: "numero", dica: "Se souber" },
      ];
    case "texto":
      return [{ k: "texto", nome: "Texto", tipo: "area" }];
  }
}

function registroDe(a: AbrirOkr, d: DadosOkr): Record<string, unknown> | undefined {
  if (a.tipo === "meta") return d.plano;
  if (a.tipo === "mrr") return d.mrr.find((r) => r.mes === a.novo?.mes);
  if (a.tipo === "texto") return d.textos.find((t) => t.chave === a.novo?.chave);
  const lista = { objetivo: d.objetivos, resultado: d.resultados, acao: d.acoes }[a.tipo];
  return a.id ? lista.find((r) => r.id === a.id) : undefined;
}

function titulo(a: AbrirOkr) {
  if (a.tipo === "texto") return NOME_TEXTO_OKR[String(a.novo?.chave)];
  if (a.tipo === "meta") return "Mudar a meta de MRR";
  if (a.tipo === "mrr") return "Registrar MRR";
  const nome = { objetivo: "objetivo", resultado: "resultado-chave", acao: "ação" }[a.tipo];
  return a.id ? `Atualizar ${nome}` : a.tipo === "acao" ? "Nova ação" : `Novo ${nome}`;
}

export function JanelaOkr({ abrir, dados, aoFechar, aoSalvar }: { abrir: AbrirOkr; dados: DadosOkr; aoFechar: () => void; aoSalvar: (historico: number | null) => void }) {
  const janela = useRef<HTMLDialogElement>(null);
  const [inicial] = useState(() => ({ status: "nao_comecou", pct: 0, quem: [], ...abrir.novo, ...registroDe(abrir, dados) }) as Record<string, unknown>);
  const lembrete = inicial.lembrete === true;
  const [campos] = useState(() => camposDe(abrir.tipo, dados, !abrir.id || lembrete));
  const [v, setV] = useState<Record<string, unknown>>(() => Object.fromEntries(campos.map((c) => [c.k, c.tipo === "numero" ? BR(inicial[c.k]) : (inicial[c.k] ?? "")])));
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  useEffect(() => janela.current?.showModal(), []);

  function mudar(k: string, valor: unknown) {
    setV((a) => {
      const n = { ...a, [k]: valor };
      if (k === "pct") {
        if (valor === 100) n.status = "concluido";
        else if (Number(valor) > 0 && ["nao_comecou", "concluido"].includes(String(a.status))) n.status = "em_andamento";
      }
      if (k === "status" && valor === "concluido" && "pct" in a) n.pct = 100;
      if (k === "mes" && abrir.tipo === "mrr") {
        const r = dados.mrr.find((x) => x.mes === valor);
        n.valor = BR(r?.valor);
        n.clientes = BR(r?.clientes);
      }
      return n;
    });
  }

  async function enviar(fn: () => Promise<{ erro?: string; historico?: number | null }>) {
    setSalvando(true);
    setErro("");
    try {
      const r = await fn();
      if (r?.erro) setErro(r.erro);
      else aoSalvar(r?.historico ?? null);
    } catch {
      setErro("Não consegui salvar agora. O que você escreveu continua aqui: tente de novo.");
    } finally {
      setSalvando(false);
    }
  }

  function salvar(e: FormEvent) {
    e.preventDefault();
    // Só o que mudou vai para o servidor, para não apagar o que outro sócio salvou em outro campo.
    const mudou = (c: Campo) => JSON.stringify(v[c.k] ?? "") !== JSON.stringify(c.tipo === "numero" ? BR(inicial[c.k]) : (inicial[c.k] ?? ""));
    const criando = abrir.tipo !== "meta" && !abrir.id;
    const envia = Object.fromEntries(campos.filter((c) => criando || mudou(c)).map((c) => [c.k, v[c.k]]));
    if (!criando && !lembrete && !Object.keys(envia).length) return aoFechar();
    enviar(() => acaoSalvarOkr(abrir.tipo, abrir.id ?? null, { ...abrir.novo, ...envia }));
  }

  const campo = (c: Campo) => {
    const id = `okr-${c.k}`, valor = v[c.k];
    if (c.tipo === "varios") {
      const l = valor as string[];
      return (
        <fieldset key={c.k}>
          <legend>{c.nome}</legend>
          {c.opcoes!.map(([k, n]) => (
            <label className="check" key={k}>
              <input type="checkbox" checked={l.includes(String(k))} onChange={(e) => mudar(c.k, e.target.checked ? [...l, String(k)] : l.filter((x) => x !== k))} />
              {n}
            </label>
          ))}
        </fieldset>
      );
    }
    return (
      <label key={c.k} htmlFor={id}>
        <span>{c.nome}{c.tipo === "faixa" && <strong>: {String(valor)}%</strong>}{c.dica && <small> {c.dica}</small>}</span>
        {c.tipo === "faixa" ? <input id={id} type="range" min={0} max={100} step={5} value={Number(valor)} onChange={(e) => mudar(c.k, Number(e.target.value))} />
          : c.tipo === "escolha" ? <select id={id} value={String(valor)} onChange={(e) => mudar(c.k, e.target.value)}>{c.opcoes!.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
          : c.tipo === "area" ? <textarea id={id} rows={3} value={String(valor)} onChange={(e) => mudar(c.k, e.target.value)} />
          : <input id={id} type={c.tipo === "data" ? "date" : "text"} inputMode={c.tipo === "numero" ? "decimal" : undefined} value={String(valor)} onChange={(e) => mudar(c.k, e.target.value)} />}
      </label>
    );
  };
  const extras = campos.filter((c) => c.mais);
  return (
    <dialog className="janela okr-janela" ref={janela} onClose={aoFechar} aria-labelledby="okr-titulo">
      <form onSubmit={salvar}>
        <h3 id="okr-titulo">{titulo(abrir)}</h3>
        {abrir.id && !lembrete && abrir.tipo !== "objetivo" && <p>{String(inicial.texto)}</p>}
        {campos.filter((c) => !c.mais).map(campo)}
        {extras.length > 0 && (
          <details>
            <summary>{abrir.tipo === "acao" ? "Mais detalhes" : "Editar texto, prazo e responsável"}</summary>
            <div>{extras.map(campo)}</div>
          </details>
        )}
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="acoes">
          <button className="primario" disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</button>
          <button type="button" onClick={aoFechar} disabled={salvando}>Cancelar</button>
          {abrir.id && ["objetivo", "resultado", "acao"].includes(abrir.tipo) && (
            <button type="button" className="link" disabled={salvando} onClick={() => enviar(() => acaoRetirarOkr(abrir.tipo, abrir.id!))}>Retirar do planejamento</button>
          )}
        </div>
      </form>
    </dialog>
  );
}

import { Fragment } from "react";
import { blocos, type Trecho } from "@/lib/formatacao";

function Linha({ ts }: { ts: Trecho[] }) {
  return (
    <>
      {ts.map((t, i) =>
        t.tipo === "negrito" ? (
          <strong key={i}>{t.texto}</strong>
        ) : t.tipo === "codigo" ? (
          <code key={i}>{t.texto}</code>
        ) : (
          <Fragment key={i}>{t.texto}</Fragment>
        ),
      )}
    </>
  );
}

export function TextoFormatado({ texto }: { texto: string }) {
  return (
    <div className="texto-evento">
      {blocos(texto).map((b, i) =>
        b.tipo === "titulo" ? (
          <p key={i} className="tf-titulo">
            <Linha ts={b.trechos} />
          </p>
        ) : b.tipo === "separador" ? (
          <hr key={i} className="tf-sep" />
        ) : b.tipo === "citacao" ? (
          <blockquote key={i} className="tf-citacao">
            {b.linhas.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Linha ts={l} />
              </Fragment>
            ))}
          </blockquote>
        ) : b.tipo === "tabela" ? (
          <div key={i} className="tf-tabela">
            <table>
              <thead>
                <tr>{b.cabecalho.map((c, j) => <th key={j}><Linha ts={c} /></th>)}</tr>
              </thead>
              <tbody>
                {b.linhas.map((l, j) => (
                  <tr key={j}>{l.map((c, k) => <td key={k}><Linha ts={c} /></td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : b.tipo === "lista" ? (
          b.ordenada ? (
            <ol key={i}>{b.itens.map((it, j) => <li key={j}><Linha ts={it} /></li>)}</ol>
          ) : (
            <ul key={i}>{b.itens.map((it, j) => <li key={j}><Linha ts={it} /></li>)}</ul>
          )
        ) : (
          <p key={i}>
            {b.linhas.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Linha ts={l} />
              </Fragment>
            ))}
          </p>
        ),
      )}
    </div>
  );
}

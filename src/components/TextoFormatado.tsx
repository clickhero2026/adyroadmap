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

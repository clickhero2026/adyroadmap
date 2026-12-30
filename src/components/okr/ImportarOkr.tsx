"use client";
import { useActionState } from "react";
import { acaoImportarOkr } from "@/app/app/okrs/actions";

export function ImportarOkr() {
  const [r, enviar, enviando] = useActionState(acaoImportarOkr, {});
  return (
    <form className="form" action={enviar}>
      <ol style={{ margin: 0, paddingLeft: 20 }}>
        <li>Abra a página Planejamento OKR e entre em Histórico.</li>
        <li>Clique em “Copiar tudo (JSON)”.</li>
        <li>Cole abaixo e importe.</li>
      </ol>
      <label>
        Dados do planejamento
        <textarea name="dados" rows={8} required spellCheck={false} />
      </label>
      {r.erro && <p className="erro" role="alert">{r.erro}</p>}
      <div>
        <button className="primario" disabled={enviando}>{enviando ? "Importando…" : "Importar planejamento"}</button>
      </div>
    </form>
  );
}

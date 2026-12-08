"use client";
// Linha compacta com botão para abrir a lista embaixo (tela Time, próxima atualização).
// Fica fechada por padrão para o quadro do time aparecer logo na primeira dobra.
import { useState, type ReactNode } from "react";

export function Recolhivel({
  resumo,
  acoes,
  rotulo = "ver lista",
  abertoInicial = false,
  children,
}: {
  resumo: ReactNode;
  acoes?: ReactNode;
  rotulo?: string;
  abertoInicial?: boolean;
  children: ReactNode;
}) {
  const [aberto, setAberto] = useState(abertoInicial);
  return (
    <div className={`atu-item${aberto ? " aberto" : ""}`}>
      <div className="atu-row">
        <div className="atu-resumo">{resumo}</div>
        <div className="atu-acoes">
          {acoes}
          <button type="button" className="link atu-toggle" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
            {aberto ? "fechar ▴" : `${rotulo} ▾`}
          </button>
        </div>
      </div>
      {aberto && <div className="atu-corpo">{children}</div>}
    </div>
  );
}

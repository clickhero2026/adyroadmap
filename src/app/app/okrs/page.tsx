// OKRs dos sócios: metas, objetivos e resultados-chave do ano. Só para quem tem login no roadmap.
import type { Metadata } from "next";
import { exigirUsuario } from "@/lib/auth";
import { lerOkr } from "@/lib/okr";
import { hojeSP } from "@/lib/rotulos";
import { ImportarOkr } from "@/components/okr/ImportarOkr";
import { PainelOkr } from "@/components/okr/PainelOkr";
import "./okrs.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "OKRs do ady", robots: { index: false } };

export default async function Okrs() {
  const eu = await exigirUsuario();
  const dados = await lerOkr();
  if (dados) return <PainelOkr dados={dados} hoje={hojeSP()} />;
  return (
    <div className="wrap" style={{ maxWidth: 820 }}>
      <header className="cabecalho">
        <div>
          <h1>OKRs</h1>
          <p>{eu.papel === "admin" ? "Traga o planejamento uma vez. Depois, todos atualizam por aqui." : "O planejamento ainda não foi importado. Peça a um admin do roadmap."}</p>
        </div>
      </header>
      {eu.papel === "admin" && <ImportarOkr />}
    </div>
  );
}

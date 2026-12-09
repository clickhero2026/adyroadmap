// Decisões do board (admin e diretores): pergunta + materiais → parecer sem viés feito por IAs de empresas diferentes.
import Link from "next/link";
import { exigirUsuario } from "@/lib/auth";
import { LIMITE_POR_DIA, MAX_CONTEXTO, MAX_PERGUNTA, NOME_STATUS_DECISAO, listarDecisoes, pedidasHoje } from "@/lib/decisoes";
import { dataHoraBR } from "@/lib/rotulos";
import { CampoAnexos } from "@/components/CampoAnexos";
import { AtualizarSozinho } from "@/components/AtualizarSozinho";
import { acaoPedirDecisao } from "../actions";

export const dynamic = "force-dynamic";

export default async function Decisoes({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  await exigirUsuario();
  const { erro } = await searchParams;
  const [lista, usadas] = await Promise.all([listarDecisoes(), pedidasHoje()]);
  const faltam = Math.max(0, LIMITE_POR_DIA - usadas);
  const andando = lista.some((d) => d.status === "na_fila" || d.status === "analisando");
  return (
    <div className="wrap" style={{ maxWidth: 1000 }}>
      {andando && <AtualizarSozinho />}
      <header className="cabecalho">
        <div>
          <h1>Decisões</h1>
          <p>
            Mande a pergunta e o que vocês já sabem. Três IAs de empresas diferentes analisam sem ver umas às outras, uma
            quarta confere as fontes e o viés, e um juiz escreve o parecer. Leva uns 5 minutos. Também dá para pedir no grupo
            dos sócios com <strong>decidir:</strong> e a pergunta.
          </p>
        </div>
        <div className={`contador-decisoes${faltam ? "" : " zerado"}`} aria-label="Decisões que ainda dá para pedir hoje">
          <strong>{faltam}</strong>
          <span>
            de {LIMITE_POR_DIA} ainda hoje
            <br />
            {usadas} {usadas === 1 ? "pedida" : "pedidas"} · zera à meia-noite
          </span>
        </div>
      </header>
      {erro && <p className="erro">{erro}</p>}

      <details className="form" open={!lista.length}>
        <summary className="btn primario">Nova decisão</summary>
        <form action={acaoPedirDecisao} style={{ display: "grid", gap: 12, marginTop: 12 }}>
          <label>
            Pergunta
            <textarea
              name="pergunta"
              rows={2}
              required
              minLength={10}
              maxLength={MAX_PERGUNTA}
              placeholder="Ex.: Qual meio de pagamento usar nas assinaturas: Stripe ou Asaas?"
            />
          </label>
          <label>
            O que vocês já sabem (opcional)
            <textarea
              name="contexto"
              rows={6}
              maxLength={MAX_CONTEXTO}
              placeholder={"Números, propostas recebidas, conversas, restrições, prazos.\nQuanto mais dado de verdade, menos suposição no parecer."}
            />
          </label>
          <CampoAnexos rotulo="Materiais (PDF ou imagens, opcional)" />
          <label className="linha" style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" name="pesquisar" style={{ width: "auto" }} />
            Buscar dados atuais na internet também (preços, regras, concorrentes)
          </label>
          <div>
            <button className="primario" type="submit" disabled={!faltam}>
              Pedir parecer
            </button>{" "}
            <span className="small muted">
              {faltam ? `Faltam ${faltam} de ${LIMITE_POR_DIA} hoje (tela e WhatsApp juntos).` : "Acabaram as de hoje; amanhã zera."}
            </span>
          </div>
        </form>
      </details>

      <section className="lista" style={{ marginTop: 16 }}>
        {!lista.length && <p className="item muted">Nenhuma decisão pedida ainda.</p>}
        {lista.map((d) => {
          const st = NOME_STATUS_DECISAO[d.status];
          return (
            <div className="item" key={d.id}>
              <div>
                <Link href={`/app/decisoes/${d.id}`}>{d.pergunta}</Link>
                {d.recomendacao && <p className="small muted" style={{ margin: "4px 0 0" }}>{d.recomendacao.replace(/\*\*/g, "")}</p>}
              </div>
              <span className="small muted">
                {d.pedida_por}
                {d.origem === "whatsapp" ? " · WhatsApp" : ""}
              </span>
              <span className={`badge ${st.cor}`}>{st.nome}</span>
              <span className="small muted">{dataHoraBR(d.criada_em)}</span>
            </div>
          );
        })}
      </section>
    </div>
  );
}

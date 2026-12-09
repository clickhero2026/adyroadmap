import Link from "next/link";
import { notFound } from "next/navigation";
import { exigirUsuario } from "@/lib/auth";
import { NOME_STATUS_DECISAO, buscarDecisao } from "@/lib/decisoes";
import { dataHoraBR, tamanhoLegivel } from "@/lib/rotulos";
import { Markdown } from "@/components/Markdown";
import { AtualizarSozinho } from "@/components/AtualizarSozinho";
import { acaoRepetirDecisao } from "../../actions";

export const dynamic = "force-dynamic";

export default async function Decisao({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erro?: string }>;
}) {
  await exigirUsuario();
  const d = await buscarDecisao(Number((await params).id));
  if (!d) notFound();
  const { erro } = await searchParams;
  const st = NOME_STATUS_DECISAO[d.status];
  const andando = d.status === "na_fila" || d.status === "analisando";
  return (
    <div className="wrap" style={{ maxWidth: 860 }}>
      {andando && <AtualizarSozinho />}
      <p className="small">
        <Link href="/app/decisoes">← Decisões</Link>
      </p>
      <header className="cabecalho">
        <div>
          <h1 style={{ fontSize: 22 }}>{d.pergunta}</h1>
          <p className="small">
            <span className={`badge ${st.cor}`}>{st.nome}</span> · pedida por {d.pedida_por}
            {d.origem === "whatsapp" ? " no WhatsApp" : ""} em {dataHoraBR(d.criada_em)}
            {d.pesquisar ? " · com busca na internet" : ""}
            {d.custo_usd ? ` · custo US$ ${Number(d.custo_usd).toFixed(2).replace(".", ",")}` : ""}
          </p>
        </div>
      </header>
      {erro && <p className="erro">{erro}</p>}

      {andando && (
        <p className="aviso">
          {d.status === "na_fila" ? "Na fila. " : "Analisando agora. "}
          Três análises independentes, checagem de fontes e viés e o parecer do juiz levam uns 5 minutos. Esta tela atualiza
          sozinha.
        </p>
      )}
      {d.status === "falhou" && (
        <div className="erro">
          A análise não terminou{d.erro ? `: ${d.erro}` : "."}
          <form action={acaoRepetirDecisao} style={{ marginTop: 8 }}>
            <input type="hidden" name="id" value={d.id} />
            <button type="submit">Tentar de novo</button>
          </form>
        </div>
      )}
      {d.parecer && (
        <article className="card" style={{ padding: "18px 20px", marginTop: 12 }}>
          <Markdown texto={d.parecer.replace(/^# .*\n+/, "").replace(/^Analistas: .*\n+/, "")} />
        </article>
      )}

      {(d.contexto || d.anexos.length > 0) && (
        <details style={{ marginTop: 16 }}>
          <summary>Materiais enviados</summary>
          {d.contexto && <p style={{ whiteSpace: "pre-wrap" }}>{d.contexto}</p>}
          {d.anexos.length > 0 && (
            <ul>
              {d.anexos.map((a) => (
                <li key={a.id}>
                  <a href={`/app/decisoes/anexos/${a.id}`} target="_blank">
                    {a.nome}
                  </a>{" "}
                  <span className="small muted">{tamanhoLegivel(a.tamanho)}</span>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}

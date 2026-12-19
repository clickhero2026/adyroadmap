// 15/12 (Rafael): tarefas já na homologação que só vão para produção quando todo o objetivo (grupo) estiver pronto.
// Ficam separadas da coluna "Testar na homologação" para não se misturar com as tarefas novas.
import Link from "next/link";
import type { GrupoGuardado } from "@/lib/dados";
import { Recolhivel } from "@/components/Recolhivel";

const n = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;

export function Guardadas({ grupos }: { grupos: GrupoGuardado[] }) {
  if (!grupos.length) return null;
  const total = grupos.reduce((s, g) => s + g.guardadas.length, 0);
  const prontos = grupos.filter((g) => !g.faltam.length).length;
  return (
    <section className="form atualizacao atu-compacta">
      <p className="atu-titulo">
        <b>🗄️ Guardadas até o grupo ficar pronto</b>
      </p>
      <Recolhivel
        resumo={
          <>
            <b>{n(total, "tarefa guardada", "tarefas guardadas")}</b>{" "}
            <span className="muted">
              · {n(grupos.length, "objetivo", "objetivos")}
              {prontos > 0 && ` · ✅ ${n(prontos, "grupo pronto para testar", "grupos prontos para testar")}`}
            </span>
          </>
        }
      >
        {grupos.map((g) => (
          <div key={g.objetivo_id} className="guardadas-grupo">
            <p>
              <b>{g.objetivo_nome}</b>{" "}
              {g.faltam.length ? (
                <span className="badge warn">
                  falta{g.faltam.length === 1 ? "" : "m"} {n(g.faltam.length, "tarefa chegar", "tarefas chegarem")} à homologação
                </span>
              ) : (
                <span className="badge done">✅ grupo todo na homologação: pode testar</span>
              )}
            </p>
            <ul className="atu-lista">
              {g.guardadas.map((t) => (
                <li key={t.id}>
                  <Link prefetch={false} href={`/app/tarefas/${t.id}?voltar=/app/time`}>{t.titulo}</Link>
                </li>
              ))}
            </ul>
            {g.faltam.length > 0 && (
              <p className="small muted">
                Ainda não chegaram:{" "}
                {g.faltam.map((f, i) => (
                  <span key={f.id}>
                    {i > 0 && " · "}
                    <Link prefetch={false} href={`/app/tarefas/${f.id}?voltar=/app/time`}>{f.titulo}</Link>
                  </span>
                ))}
              </p>
            )}
          </div>
        ))}
      </Recolhivel>
    </section>
  );
}

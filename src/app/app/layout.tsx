import { exigirUsuario } from "@/lib/auth";
import Link from "next/link";
import { Nav } from "@/components/Nav";
import { alertaDosAgentes } from "@/lib/dados";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await exigirUsuario();
  const alerta = u.papel === "admin" ? await alertaDosAgentes() : null;
  return (
    <>
      <header className="topbar">
        <div className="inner">
          <span className="marca">ady · roadmap</span>
          <Nav admin={u.papel === "admin"} esperando={alerta?.esperando ?? 0} />
          <div className="usuario">
            {u.nome}
            {u.papel === "diretor" && <span className="badge mute">Diretor</span>}
            <form action="/sair" method="post">
              <button className="link" type="submit">
                Sair
              </button>
            </form>
          </div>
        </div>
      </header>
      {alerta?.erro && (
        <div className="faixa-alerta" role="alert">
          Os agentes informaram um problema: {alerta.erro} · <Link href="/app/time">ver o time</Link>
        </div>
      )}
      {children}
    </>
  );
}

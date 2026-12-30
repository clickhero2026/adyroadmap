"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Telas reunidas em Configurações (só admin). */
export const CONFIGURACOES = [
  ["/app/areas", "Áreas e objetivos"],
  ["/app/whatsapp", "WhatsApp"],
  ["/app/usuarios", "Usuários"],
] as const;

const ITENS = [
  ["/app/tarefas", "Tarefas", true],
  ["/app/time", "Time", true],
  ["/app/diretores", "Diretores", false],
  ["/app/roadmap", "Roadmap interno", false],
  ["/app/okrs", "OKRs", false],
  ["/app/decisoes", "Decisões", false],
] as const;

/** `esperando`: tarefas dos agentes que precisam do Rafael (aparece ao lado de "Time"). */
export function Nav({ admin, esperando = 0 }: { admin: boolean; esperando?: number }) {
  const p = usePathname();
  const emConfig = CONFIGURACOES.some(([href]) => p.startsWith(href));
  return (
    <nav aria-label="Telas">
      {ITENS.filter(([, , soAdmin]) => admin || !soAdmin).map(([href, nome]) => (
        <Link key={href} href={href} prefetch={false} aria-current={p.startsWith(href) ? "page" : undefined}>
          {nome}
          {href === "/app/time" && esperando > 0 && <span className="contador"> {esperando}</span>}
        </Link>
      ))}
      {admin && (
        <Link href="/app/configuracoes" prefetch={false} aria-current={emConfig ? "page" : undefined}>
          Configurações
        </Link>
      )}
      <Link href="/" target="_blank" prefetch={false}>
        Roadmap público ↗
      </Link>
    </nav>
  );
}

/** Abas no topo das telas de Configurações. */
export function AbasConfiguracoes() {
  const p = usePathname();
  return (
    <nav className="filtros abas-config" aria-label="Configurações">
      {CONFIGURACOES.map(([href, nome]) => (
        <Link key={href} href={href} prefetch={false} aria-current={p.startsWith(href)}>
          {nome}
        </Link>
      ))}
    </nav>
  );
}

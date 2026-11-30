"use client";
// Formulário que salva sozinho: listas e datas ao mudar, textos ao sair do campo (ou após uma pausa digitando).
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

type Estado = { tipo: "ok" | "salvando" | "erro" | "pendente"; msg?: string };

export function FormAutoSalvar({
  acao,
  className,
  children,
}: {
  acao: (form: FormData) => Promise<{ erro?: string }>;
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const ultimo = useRef<string>("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fila = useRef<Promise<void>>(Promise.resolve());
  const [estado, setEstado] = useState<Estado | null>(null);

  const assinatura = (f: FormData) => JSON.stringify([...f.entries()].map(([k, v]) => [k, String(v)]));

  function salvar() {
    if (timer.current) clearTimeout(timer.current);
    const form = ref.current;
    if (!form) return;
    const dados = new FormData(form);
    const sig = assinatura(dados);
    if (!ultimo.current) ultimo.current = sig; // primeira chamada sem mudança real
    if (sig === ultimo.current) return;
    // Salvamentos em sequência: o último sempre chega por último.
    fila.current = fila.current.then(async () => {
      setEstado({ tipo: "salvando" });
      try {
        const r = await acao(dados);
        if (r.erro) {
          setEstado({ tipo: "erro", msg: r.erro });
          return;
        }
        ultimo.current = sig;
        setEstado({ tipo: "ok" });
        router.refresh();
      } catch {
        setEstado({ tipo: "erro", msg: "Não consegui salvar. Confira a conexão e tente de novo." });
      }
    });
  }

  function depois(ms: number) {
    if (timer.current) clearTimeout(timer.current);
    setEstado({ tipo: "pendente" });
    timer.current = setTimeout(salvar, ms);
  }

  const ehTexto = (el: EventTarget) =>
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["date", "checkbox", "radio"].includes(el.type));

  return (
    <form
      ref={ref}
      className={className}
      onFocus={() => {
        if (!ultimo.current && ref.current) ultimo.current = assinatura(new FormData(ref.current));
      }}
      onChange={(e) => (ehTexto(e.target) ? depois(1500) : depois(0))}
      onBlur={(e) => ehTexto(e.target) && salvar()}
      onSubmit={(e) => {
        e.preventDefault();
        salvar();
      }}
    >
      {children}
      <p className={`small salvamento ${estado?.tipo ?? ""}`} aria-live="polite">
        {estado?.tipo === "salvando" && "Salvando…"}
        {estado?.tipo === "pendente" && "Alterações não salvas…"}
        {estado?.tipo === "ok" && "Salvo ✓"}
        {estado?.tipo === "erro" && `Não salvou: ${estado.msg}`}
        {!estado && "As alterações são salvas sozinhas."}
      </p>
    </form>
  );
}

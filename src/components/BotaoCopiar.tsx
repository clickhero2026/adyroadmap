"use client";
import { useState } from "react";

export function BotaoCopiar({ texto, rotulo = "Copiar mensagem" }: { texto: string; rotulo?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texto);
          setOk(true);
          setTimeout(() => setOk(false), 2000);
        } catch {
          setOk(false);
        }
      }}
    >
      {ok ? "Copiado ✓" : rotulo}
    </button>
  );
}

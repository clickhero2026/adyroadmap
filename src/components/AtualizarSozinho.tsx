"use client";
// Recarrega os dados da tela a cada poucos segundos (QR do WhatsApp, parecer andando, tela Time).
// 19/12: com a aba escondida (outra aba, janela minimizada) não recarrega: só gastava o servidor.
// Quando a aba volta a aparecer, recarrega na hora.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function AtualizarSozinho({ segundos = 3 }: { segundos?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, segundos * 1000);
    const aoVoltar = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [router, segundos]);
  return null;
}

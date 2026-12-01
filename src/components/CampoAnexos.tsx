"use client";
// Campo de anexos: clicar, arrastar arquivos ou colar um print (Cmd+V) dentro do formulário.
// Mostra a miniatura das imagens antes de enviar. Os arquivos vão no campo "anexos" do formulário.
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { tamanhoLegivel } from "@/lib/rotulos";

const ACEITA = ".pdf,.jpg,.jpeg,.png,.heic,.heif,.webp,.gif,application/pdf,image/jpeg,image/png,image/heic,image/heif,image/webp,image/gif";
const EXTENSOES = new Set(["pdf", "jpg", "jpeg", "png", "heic", "heif", "webp", "gif"]);
// Mesmos limites do servidor (src/lib/dados.ts).
const LIMITE_MB = 15;
const TOTAL_MB = 40;
const MAXIMO = 10;

type Escolhido = { arquivo: File; previa: string | null };

const extensao = (n: string) => (n.includes(".") ? n.split(".").pop()!.toLowerCase() : "");

function Enviando() {
  const { pending } = useFormStatus();
  return pending ? <span className="small muted">Enviando…</span> : null;
}

export function CampoAnexos({ rotulo = "Anexos", compacto = false }: { rotulo?: string; compacto?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const [lista, setLista] = useState<Escolhido[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [sobre, setSobre] = useState(false);

  // Mantém o <input type="file"> igual à lista da tela (é ele que vai no formulário).
  function aplicar(novos: Escolhido[]) {
    const dt = new DataTransfer();
    novos.forEach((e) => dt.items.add(e.arquivo));
    if (input.current) input.current.files = dt.files;
    setLista(novos);
  }

  function adicionar(arquivos: File[]) {
    setErro(null);
    const aceitos: Escolhido[] = [];
    for (const f of arquivos) {
      const nome = f.name || `print-${Date.now()}.png`;
      const arquivo = f.name ? f : new File([f], nome, { type: f.type });
      if (!EXTENSOES.has(extensao(nome))) {
        setErro(`"${nome}": envie PDF ou imagem (JPG, PNG, HEIC, WEBP).`);
        continue;
      }
      if (f.size > LIMITE_MB * 1024 * 1024) {
        setErro(`"${nome}" passa de ${LIMITE_MB} MB.`);
        continue;
      }
      const mostra = arquivo.type.startsWith("image/") && !/heic|heif/.test(arquivo.type) && !/\.(heic|heif)$/i.test(nome);
      aceitos.push({ arquivo, previa: mostra ? URL.createObjectURL(arquivo) : null });
    }
    let novos = [...lista, ...aceitos];
    if (novos.length > MAXIMO) {
      setErro(`No máximo ${MAXIMO} arquivos por envio.`);
      novos = novos.slice(0, MAXIMO);
    }
    if (novos.reduce((n, e) => n + e.arquivo.size, 0) > TOTAL_MB * 1024 * 1024) {
      setErro(`Os arquivos juntos passam de ${TOTAL_MB} MB.`);
      return;
    }
    aplicar(novos);
  }

  function tirar(i: number) {
    const e = lista[i];
    if (e.previa) URL.revokeObjectURL(e.previa);
    aplicar(lista.filter((_, j) => j !== i));
  }

  // Colar um print em qualquer lugar do formulário anexa a imagem. Depois do envio, o formulário limpa.
  useEffect(() => {
    const form = caixa.current?.closest("form");
    if (!form) return;
    const colar = (ev: ClipboardEvent) => {
      const arquivos = [...(ev.clipboardData?.files ?? [])];
      if (!arquivos.length) return;
      ev.preventDefault();
      adicionar(arquivos);
    };
    const limpar = () => {
      lista.forEach((e) => e.previa && URL.revokeObjectURL(e.previa));
      setLista([]);
      setErro(null);
    };
    form.addEventListener("paste", colar);
    form.addEventListener("reset", limpar);
    return () => {
      form.removeEventListener("paste", colar);
      form.removeEventListener("reset", limpar);
    };
  });

  return (
    <div className={`anexos-campo${compacto ? " compacto" : ""}`} ref={caixa}>
      {rotulo && <span className="anexos-rotulo">{rotulo}</span>}
      <div
        className={`zona-anexo${sobre ? " sobre" : ""}`}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.current?.click())}
        onDragOver={(e) => {
          e.preventDefault();
          setSobre(true);
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={(e) => {
          e.preventDefault();
          setSobre(false);
          adicionar([...e.dataTransfer.files]);
        }}
        role="button"
        tabIndex={0}
      >
        <span className="zona-icone" aria-hidden>
          📎
        </span>
        <span>
          <b>Anexar arquivo</b> ou arraste aqui
          {!compacto && <span className="small muted"> · também dá para colar um print (Cmd+V)</span>}
          <br />
          <span className="small muted">PDF, JPG, PNG ou HEIC · até {LIMITE_MB} MB cada</span>
        </span>
      </div>
      <input
        ref={input}
        type="file"
        name="anexos"
        multiple
        accept={ACEITA}
        hidden
        onChange={(e) => {
          // O navegador troca a seleção a cada escolha: junta com o que já estava na lista.
          const novos = [...(e.target.files ?? [])];
          const antes = lista;
          const dt = new DataTransfer();
          antes.forEach((x) => dt.items.add(x.arquivo));
          e.target.files = dt.files;
          adicionar(novos);
        }}
      />
      {erro && <p className="small txt-late">{erro}</p>}
      {lista.length > 0 && (
        <ul className="anexos-escolhidos">
          {lista.map((e, i) => (
            <li key={i}>
              {e.previa ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={e.previa} alt="" />
              ) : (
                <span className={`anexo-ico ${extensao(e.arquivo.name) === "pdf" ? "pdf" : "img"}`}>{extensao(e.arquivo.name).toUpperCase()}</span>
              )}
              <span className="anexo-nome">
                {e.arquivo.name}
                <span className="small muted">{tamanhoLegivel(e.arquivo.size)}</span>
              </span>
              <button type="button" className="tirar" onClick={() => tirar(i)} aria-label={`Tirar ${e.arquivo.name}`}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <Enviando />
    </div>
  );
}

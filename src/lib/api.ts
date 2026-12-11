import { NextResponse } from "next/server";
import { tokenAgentesValido, tokenApiValido, tokenConsultaValido } from "./auth";
import { ErroValidacao } from "./dados";

/** Envolve uma rota da API: confere o token e traduz erros de validação em 400. */
export function rotaApi<A extends unknown[]>(fn: (req: Request, ...args: A) => Promise<unknown>, conferir = tokenApiValido) {
  return async (req: Request, ...args: A) => {
    if (!conferir(req)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
    try {
      const out = await fn(req, ...args);
      return out instanceof Response ? out : NextResponse.json(out);
    } catch (e) {
      if (e instanceof ErroValidacao) return NextResponse.json({ erro: e.message }, { status: 400 });
      if (e instanceof SyntaxError) return NextResponse.json({ erro: "JSON inválido" }, { status: 400 });
      throw e;
    }
  };
}

/** Rotas do orquestrador do time de agentes: só aceitam o AGENTES_API_TOKEN. */
export function rotaAgentes<A extends unknown[]>(fn: (req: Request, ...args: A) => Promise<unknown>) {
  return rotaApi(fn, tokenAgentesValido);
}

/** Consulta das tarefas pelos agentes (Claude Code na VPS): só leitura, com o token de consulta. */
export function rotaConsulta<A extends unknown[]>(fn: (req: Request, ...args: A) => Promise<unknown>) {
  return rotaApi(fn, tokenConsultaValido);
}

/** Devolve o arquivo de um anexo. ?baixar=1 força o download; sem ele, abre no navegador. */
export function respostaAnexo(a: { nome: string; tipo: string; dados: Buffer }, req: Request) {
  const baixar = new URL(req.url).searchParams.has("baixar");
  const nome = encodeURIComponent(a.nome);
  return new Response(new Uint8Array(a.dados), {
    headers: {
      "Content-Type": a.tipo,
      "Content-Length": String(a.dados.length),
      "Content-Disposition": `${baixar ? "attachment" : "inline"}; filename*=UTF-8''${nome}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400",
    },
  });
}

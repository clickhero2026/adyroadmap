// Recebe as Anotações do Gemini mandadas pelo Google Apps Script da conta do Rafael (token próprio, ver src/lib/reunioes.ts).
import { rotaApi } from "@/lib/api";
import { receberReuniao, tokenReunioesValido, type ReuniaoRecebida } from "@/lib/reunioes";

export const dynamic = "force-dynamic";

export const POST = rotaApi(async (req: Request) => receberReuniao((await req.json()) as ReuniaoRecebida), tokenReunioesValido);

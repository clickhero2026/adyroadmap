// GET /api/agentes/decisoes: decisões do board esperando análise, com os materiais (texto e anexos).
import { filaDecisoes } from "@/lib/decisoes";
import { rotaAgentes } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = rotaAgentes(async () => filaDecisoes());

import { NextResponse } from "next/server";
import { auditar } from "@/lib/audit";
import { exigirRol } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Tipos de trabajo que una persona puede lanzar desde el panel (todos de LECTURA en Siigo). */
const PERMITIDOS = new Set(["sync.maestros", "sync.balance", "entrenamiento.paso", "sync.incremental", "aprendizaje.reconstruir", "backtest.ejecutar", "compras.proponer"]);

/** Encola un trabajo para el worker de 24 h. Body: { orgId, tipo, payload? } */
export async function POST(req: Request) {
  const { orgId, tipo, payload } = await req.json();
  if (!orgId || !PERMITIDOS.has(tipo)) return NextResponse.json({ error: "orgId y tipo válido son obligatorios" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador"]);
  if ("error" in g) return g.error;
  const p = payload && typeof payload === "object" ? payload : {};
  if (tipo === "entrenamiento.paso" && !/^\d{4}-\d{2}-\d{2}$/.test(p.desde ?? "")) return NextResponse.json({ error: "desde (YYYY-MM-DD) es obligatorio" }, { status: 400 });
  const { data, error } = await supabaseAdmin().from("jobs").insert({ org_id: orgId, tipo, payload: p, clave_unica: `manual:${tipo}:${orgId}` }).select("id").single();
  if (error) return NextResponse.json({ error: /clave_unica|duplicate/i.test(error.message) ? "Ya hay uno igual en curso o pendiente" : error.message }, { status: 409 });
  await auditar({ orgId, userId: g.user.id, accion: `job.encolar.${tipo}`, detalle: p });
  return NextResponse.json({ id: data.id });
}

/** Últimos trabajos de la empresa. GET ?orgId= */
export async function GET(req: Request) {
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId obligatorio" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador", "auxiliar"]);
  if ("error" in g) return g.error;
  const { data } = await supabaseAdmin().from("jobs").select("id,tipo,estado,intentos,ultimo_error,creado_en,terminado_en").eq("org_id", orgId).order("id", { ascending: false }).limit(12);
  return NextResponse.json({ jobs: data ?? [] });
}

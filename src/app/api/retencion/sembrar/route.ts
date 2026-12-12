import { NextResponse } from "next/server";
import { auditar } from "@/lib/audit";
import { exigirRol } from "@/lib/auth";
import { sembrarRetencion } from "@/lib/retencion/cargar";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Carga la tabla 2026 de la firma y sugiere el concepto de cada impuesto de retefuente de la empresa. */
export async function POST(req: Request) {
  const { orgId } = await req.json();
  if (!orgId) return NextResponse.json({ error: "orgId obligatorio" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador"]);
  if ("error" in g) return g.error;
  const r = await sembrarRetencion(supabaseAdmin(), orgId);
  await auditar({ orgId, userId: g.user.id, accion: "retencion.sembrar", detalle: r });
  return NextResponse.json(r);
}

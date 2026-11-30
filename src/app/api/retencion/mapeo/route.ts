import { NextResponse } from "next/server";
import { auditar } from "@/lib/audit";
import { exigirRol } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Asocia un impuesto de retefuente de Siigo con un concepto de la tabla de bases. Body: { orgId, impuestoId, conceptoId|null } */
export async function PUT(req: Request) {
  const { orgId, impuestoId, conceptoId } = await req.json();
  if (!orgId || !impuestoId) return NextResponse.json({ error: "orgId e impuestoId son obligatorios" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador"]);
  if ("error" in g) return g.error;
  const { error } = await supabaseAdmin().from("retencion_mapeo").update({ concepto_id: conceptoId || null }).eq("org_id", orgId).eq("impuesto_id", String(impuestoId));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await auditar({ orgId, userId: g.user.id, accion: "retencion.mapeo", detalle: { impuestoId, conceptoId } });
  return NextResponse.json({ ok: true });
}

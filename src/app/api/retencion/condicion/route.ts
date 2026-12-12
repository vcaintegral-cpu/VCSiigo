import { NextResponse } from "next/server";
import { auditar } from "@/lib/audit";
import { exigirRol } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

const MOTIVOS = new Set(["autorretenedor", "regimen_especial", "no_sujeto", "gran_contribuyente", "no_declarante", "otro"]);

/**
 * Confirma a mano si a un proveedor se le puede retener. Lo manual manda sobre lo aprendido y el aprendizaje no lo sobreescribe.
 * Body: { orgId, nit, estado: "retenible"|"no_retenible"|"desconocido", motivo?, impuestoId?, conceptoId? }
 */
export async function PUT(req: Request) {
  const { orgId, nit, estado, motivo, impuestoId, conceptoId } = await req.json();
  if (!orgId || !nit || !["retenible", "no_retenible", "desconocido"].includes(estado)) return NextResponse.json({ error: "orgId, nit y estado válido son obligatorios" }, { status: 400 });
  if (estado === "no_retenible" && !MOTIVOS.has(motivo)) return NextResponse.json({ error: "Indique el motivo por el que no se retiene" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador"]);
  if ("error" in g) return g.error;
  const db = supabaseAdmin();
  let tarifa: number | null = null;
  if (estado === "retenible") {
    if (!impuestoId) return NextResponse.json({ error: "Para marcarlo retenible indique el impuesto de retefuente" }, { status: 400 });
    const { data: m } = await db.from("retencion_mapeo").select("tarifa,concepto_id").eq("org_id", orgId).eq("impuesto_id", String(impuestoId)).maybeSingle();
    tarifa = m?.tarifa == null ? null : Number(m.tarifa);
  }
  const { error } = await db.from("condicion_retencion").upsert({
    org_id: orgId, tercero_nit: String(nit).replace(/\D/g, ""), estado, motivo: estado === "no_retenible" ? motivo : null,
    impuesto_id: estado === "retenible" ? String(impuestoId) : null, concepto_id: estado === "retenible" ? (conceptoId || null) : null, tarifa,
    fuente: "manual", evidencia: { nota: "Confirmado por una persona" }, confirmado_por: g.user.id, actualizado_en: new Date().toISOString(),
  }, { onConflict: "org_id,tercero_nit" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await auditar({ orgId, userId: g.user.id, accion: "retencion.condicion", detalle: { nit, estado, motivo, impuestoId } });
  return NextResponse.json({ ok: true });
}

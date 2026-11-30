import { NextResponse } from "next/server";
import { auditar } from "@/lib/audit";
import { exigirRol } from "@/lib/auth";
import { hojasDeExcel } from "@/lib/excel-lector";
import { leerTablaBases } from "@/lib/retencion/importar";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Carga una tabla de bases mínimas desde Excel (columnas: concepto, base_uvt, tarifa_declarante, tarifa_no_declarante, id, notas). */
export async function POST(req: Request) {
  const f = await req.formData();
  const orgId = String(f.get("orgId") ?? ""), archivo = f.get("archivo");
  const year = Number(f.get("year")), uvt = Number(f.get("uvt")), desde = String(f.get("valid_from") ?? ""), hasta = String(f.get("valid_to") ?? "") || null;
  if (!orgId || !(archivo instanceof File) || !year || !(uvt > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(desde)) return NextResponse.json({ error: "orgId, archivo, year, uvt y valid_from (AAAA-MM-DD) son obligatorios" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador"]);
  if ("error" in g) return g.error;
  let t;
  try { t = leerTablaBases(hojasDeExcel(Buffer.from(await archivo.arrayBuffer()))[0]!); } catch (e: any) { return NextResponse.json({ error: e?.message }, { status: 422 }); }
  if (!t.conceptos.length) return NextResponse.json({ error: "El Excel no trae conceptos válidos" }, { status: 422 });
  const { error } = await supabaseAdmin().from("retencion_tablas").upsert({ org_id: orgId, year, valid_from: desde, valid_to: hasta, uvt, source: `Excel ${archivo.name}`, concepts: t.conceptos }, { onConflict: "org_id,valid_from" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await auditar({ orgId, userId: g.user.id, accion: "retencion.importar", detalle: { year, desde, conceptos: t.conceptos.length } });
  return NextResponse.json({ conceptos: t.conceptos.length, ignoradas: t.ignoradas });
}

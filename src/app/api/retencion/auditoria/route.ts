import * as XLSX from "xlsx";
import { NextResponse } from "next/server";
import { exigirRol } from "@/lib/auth";
import { leerTodo } from "@/lib/compras/procesar";
import { cargarContextoRetencion } from "@/lib/retencion/cargar";
import { retencionesBajoBase, type DocCompra } from "@/lib/retencion/auditoria";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Retenciones de compras practicadas bajo la base mínima. GET ?orgId=&desde=YYYY-MM-DD[&formato=xlsx] */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const orgId = u.searchParams.get("orgId");
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get("desde") ?? "") ? u.searchParams.get("desde")! : "2026-01-01";
  if (!orgId) return NextResponse.json({ error: "orgId obligatorio" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador", "auxiliar"]);
  if ("error" in g) return g.error;
  const db = supabaseAdmin();

  const { tablas, mapeo } = await cargarContextoRetencion(db, orgId);
  if (!tablas.length) return NextResponse.json({ error: "Falta cargar la tabla de bases mínimas" }, { status: 409 });
  const { data: imp } = await db.from("retencion_mapeo").select("impuesto_id,nombre").eq("org_id", orgId).limit(500);
  const filas = await leerTodo<any>((a, b) => db.from("siigo_documentos").select("siigo_id,nombre,fecha,tercero_nit,items:crudo->items,obs:crudo->observations").eq("org_id", orgId).eq("tipo", "compra").gte("fecha", desde).order("siigo_id").range(a, b));
  const docs: DocCompra[] = filas.map((x) => ({ nombre: x.nombre, fecha: x.fecha, nit: String(x.tercero_nit ?? ""), observaciones: x.obs, items: x.items ?? [] }));

  const proveedor = new Map<string, string>();
  const nits = [...new Set(docs.map((d) => d.nit).filter(Boolean))];
  for (let i = 0; i < nits.length; i += 100) {
    const { data: ts } = await db.from("siigo_terceros").select("nit,nombre").eq("org_id", orgId).in("nit", nits.slice(i, i + 100)).limit(1000);
    for (const t of ts ?? []) proveedor.set(String(t.nit), String(t.nombre ?? ""));
  }
  const rows = retencionesBajoBase(docs, { mapeo, tablas, nombreImpuesto: new Map((imp ?? []).map((m) => [String(m.impuesto_id), String(m.nombre ?? "")])), proveedor });
  const total = rows.reduce((s, r) => s + r.retencion, 0);

  if (u.searchParams.get("formato") === "xlsx") {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((r) => ({
      Factura: r.factura, Fecha: r.fecha, NIT: r.nit, Proveedor: r.proveedor, Impuesto: r.impuesto, "Tarifa %": r.tarifa, "Base de la retención": r.base, "Base mínima": r.baseMinima, "Retención practicada": r.retencion, Concepto: r.concepto, Observaciones: r.observaciones,
    }))), "Retenciones bajo la base");
    const porProv = new Map<string, { nit: string; proveedor: string; facturas: number; retencion: number }>();
    for (const r of rows) { const e = porProv.get(r.nit) ?? porProv.set(r.nit, { nit: r.nit, proveedor: r.proveedor, facturas: 0, retencion: 0 }).get(r.nit)!; e.facturas++; e.retencion += r.retencion; }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...porProv.values()].sort((a, b) => b.retencion - a.retencion).map((e) => ({ NIT: e.nit, Proveedor: e.proveedor, Facturas: e.facturas, "Retención practicada": Math.round(e.retencion * 100) / 100 }))), "Por proveedor");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="retenciones-bajo-la-base-${desde}.xlsx"` } });
  }
  return NextResponse.json({ desde, facturas: rows.length, retencionTotal: Math.round(total * 100) / 100, filas: rows.slice(0, 30) });
}

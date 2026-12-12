import { NextResponse } from "next/server";
import { auditar } from "@/lib/audit";
import { exigirRol } from "@/lib/auth";
import { hojasDeExcel } from "@/lib/excel-lector";
import { leerRecibidos } from "@/lib/ingesta/recibidos";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const maxDuration = 60;

/**
 * Carga manual del Excel RECIBIDOS. Guarda cada factura como borrador (huella = CUFE: no se duplica), registra las notas crédito
 * de proveedor como AVISO y los PENDIENTES del procesador como excepción, y encola el cálculo de propuestas. No toca Siigo.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const orgId = String(form.get("orgId") ?? "");
  const archivo = form.get("archivo");
  if (!orgId || !(archivo instanceof File)) return NextResponse.json({ error: "orgId y archivo son obligatorios" }, { status: 400 });
  if (archivo.size > 20 * 1024 * 1024) return NextResponse.json({ error: "El archivo supera 20 MB" }, { status: 413 });
  const g = await exigirRol(orgId, ["admin", "contador"]);
  if ("error" in g) return g.error;

  let r;
  try { r = leerRecibidos(hojasDeExcel(Buffer.from(await archivo.arrayBuffer()))); }
  catch (e: any) { return NextResponse.json({ error: e?.message ?? "No se pudo leer el archivo" }, { status: 422 }); }

  const db = supabaseAdmin();
  const filas = r.facturas.map((f) => ({
    org_id: orgId, tipo: f.esNotaCredito ? "nota_credito_proveedor" : "compra", origen: "carga_manual", huella: f.cufe,
    tercero_nit: f.emisorNit, fecha: f.fecha || null, total: f.total, estado: "borrador", propuesta: { factura: f },
  }));
  let nuevas = 0;
  for (let i = 0; i < filas.length; i += 100) {
    const lote = filas.slice(i, i + 100);
    const { data, error } = await db.from("documentos_causacion").upsert(lote, { onConflict: "org_id,tipo,huella", ignoreDuplicates: true }).select("id");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    nuevas += data?.length ?? 0;
  }

  // Las notas crédito no se causan: quedan como aviso para registrarlas a mano
  const nc = r.facturas.filter((f) => f.esNotaCredito);
  if (nc.length) {
    const { data: docs } = await db.from("documentos_causacion").select("id,huella").eq("org_id", orgId).eq("tipo", "nota_credito_proveedor").in("huella", nc.map((f) => f.cufe));
    const { data: yaAvisadas } = await db.from("excepciones").select("documento_id").eq("org_id", orgId).eq("motivo", "nota_credito").eq("estado", "abierta").in("documento_id", (docs ?? []).map((d) => d.id));
    const ya = new Set((yaAvisadas ?? []).map((x) => x.documento_id));
    const porCufe = new Map(nc.map((f) => [f.cufe, f]));
    const nuevasEx = (docs ?? []).filter((d) => !ya.has(d.id)).map((d) => ({ org_id: orgId, documento_id: d.id, motivo: "nota_credito", detalle: { mensaje: "Nota crédito de proveedor: registrar manualmente en Siigo para que todo cruce", numero: porCufe.get(d.huella)?.numeroCompleto, nit: porCufe.get(d.huella)?.emisorNit, proveedor: porCufe.get(d.huella)?.emisorNombre, total: porCufe.get(d.huella)?.total, fecha: porCufe.get(d.huella)?.fecha } }));
    if (nuevasEx.length) await db.from("excepciones").insert(nuevasEx);
  }

  if (r.pendientes.length) {
    const { data: abiertas } = await db.from("excepciones").select("detalle").eq("org_id", orgId).eq("motivo", "pendiente_procesador").eq("estado", "abierta");
    const yaCufe = new Set((abiertas ?? []).map((x: any) => x.detalle?.cufe));
    const nuevasP = r.pendientes.filter((p) => !yaCufe.has(p.cufe)).map((p) => ({ org_id: orgId, documento_id: null, motivo: "pendiente_procesador", detalle: { mensaje: p.motivo || "El procesador no pudo leer este documento", motivoProcesador: p.motivo || null, numero: p.numero, cufe: p.cufe, nit: p.nitEmisor } }));
    if (nuevasP.length) await db.from("excepciones").insert(nuevasP);
  }

  await db.from("jobs").insert({ org_id: orgId, tipo: "compras.proponer", payload: {}, clave_unica: `proponer:${orgId}` });  // si ya hay uno pendiente, el índice único lo ignora
  await auditar({ orgId, userId: g.user.id, accion: "ingesta.recibidos", detalle: { facturas: r.facturas.length, nuevas, notasCredito: nc.length, pendientes: r.pendientes.length } });
  return NextResponse.json({ facturas: r.facturas.length, nuevas, yaCargadas: r.facturas.length - nuevas, notasCredito: nc.length, pendientes: r.pendientes.length, advertencias: r.advertencias.slice(0, 10) });
}

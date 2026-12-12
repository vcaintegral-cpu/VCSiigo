import { NextResponse } from "next/server";
import { exigirRol } from "@/lib/auth";
import { candidatosPorTarifa, cargarContextoRetencion } from "@/lib/retencion/cargar";
import { baseMinima } from "@/lib/retencion/decidir";
import { SUGERENCIA_POR_RESPONSABILIDAD } from "@/lib/retencion/tipos";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Tablas de bases, mapeo impuesto→concepto y condición de los proveedores. GET ?orgId= */
export async function GET(req: Request) {
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId obligatorio" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador", "auxiliar"]);
  if ("error" in g) return g.error;
  const db = supabaseAdmin();
  const hoy = new Date().toISOString().slice(0, 10);

  const { tablas } = await cargarContextoRetencion(db, orgId);
  const { data: mapeo } = await db.from("retencion_mapeo").select("impuesto_id,nombre,tarifa,concepto_id").eq("org_id", orgId).order("nombre").limit(500);
  // Los nombres y bases de la lista salen de la tabla GENERAL (la de más conceptos), no de la excepción de mayo-junio que repite algunos ids.
  const conceptos = [...new Map([...tablas].sort((a, b) => b.concepts.length - a.concepts.length).flatMap((t) => t.concepts).reverse().map((c) => [c.id, { id: c.id, concepto: c.concepto, base_uvt: c.base_uvt }] as const)).values()].reverse();

  const { data: conds } = await db.from("condicion_retencion").select("*").eq("org_id", orgId).limit(3000);
  const orden = { desconocido: 0, no_retenible: 1, retenible: 2 } as Record<string, number>;
  const lista = (conds ?? []).sort((a, b) => (orden[a.estado] ?? 9) - (orden[b.estado] ?? 9)).slice(0, 200);
  const nits = lista.map((c) => c.tercero_nit);
  const { data: ter } = nits.length ? await db.from("siigo_terceros").select("nit,nombre,responsabilidades").eq("org_id", orgId).in("nit", nits) : { data: [] as any[] };
  const info = new Map((ter ?? []).map((t: any) => [String(t.nit), t]));
  const resumen = { retenible: 0, no_retenible: 0, desconocido: 0, manuales: 0 };
  for (const c of conds ?? []) { resumen[c.estado as keyof typeof resumen]++; if (c.fuente === "manual") resumen.manuales++; }

  return NextResponse.json({
    tablas: tablas.map((t) => ({ year: t.year, valid_from: t.valid_from, valid_to: t.valid_to, uvt: t.uvt, conceptos: t.concepts.length, source: t.source })),
    conceptos,
    mapeo: (mapeo ?? []).map((m) => ({ ...m, baseMinima: m.concepto_id ? baseMinima(tablas, m.concepto_id, hoy)?.valor ?? null : null, candidatos: candidatosPorTarifa(tablas, m.tarifa == null ? null : Number(m.tarifa)) })),
    resumen,
    condiciones: lista.map((c) => {
      const nombreImp = new Map((mapeo ?? []).map((m) => [String(m.impuesto_id), String(m.nombre ?? m.impuesto_id)]));
      const alternativas = ((c.evidencia?.alternativas as any[]) ?? []).map((a) => `${nombreImp.get(String(a.impuestoId)) ?? a.impuestoId} (${a.usos})`);
      const t: any = info.get(String(c.tercero_nit));
      const resp: string[] = ((t?.responsabilidades as any[]) ?? []).map((r) => String(r?.code ?? ""));
      return { nit: c.tercero_nit, nombre: t?.nombre ?? null, estado: c.estado, motivo: c.motivo, fuente: c.fuente, impuestoId: c.impuesto_id, conceptoId: c.concepto_id, evidencia: c.evidencia, alternativas, responsabilidades: resp, pista: resp.map((x) => SUGERENCIA_POR_RESPONSABILIDAD[x]).filter(Boolean)[0] ?? null };
    }),
  });
}

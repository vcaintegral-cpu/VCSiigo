import { NextResponse } from "next/server";
import { exigirRol } from "@/lib/auth";
import { curvaUmbrales } from "@/lib/compras/comparar";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Resumen de compras cargadas (modo sombra), excepciones abiertas y avisos de notas crédito. GET ?orgId= */
export async function GET(req: Request) {
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId obligatorio" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador", "auxiliar"]);
  if ("error" in g) return g.error;
  const db = supabaseAdmin();

  const conteo = async (estado: string) => (await db.from("documentos_causacion").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("tipo", "compra").eq("estado", estado)).count ?? 0;
  const [borrador, listo, excepcion] = await Promise.all([conteo("borrador"), conteo("listo"), conteo("excepcion")]);

  // Modo sombra con datos reales: compras del archivo que YA estaban en Siigo, comparadas con lo que el motor habría propuesto
  const { data: yas } = await db.from("documentos_causacion").select("tercero_nit,c:propuesta->resultado->comparacion,f:propuesta->factura").eq("org_id", orgId).eq("tipo", "compra").eq("estado", "ya_en_siigo").limit(2000);
  const comps = (yas ?? []) as any[];
  const yaEnSiigo = {
    total: comps.length,
    coinciden: comps.filter((x) => x.c?.resultado === "coincide").length,
    autoCorrectas: comps.filter((x) => x.c?.autoCorrecto).length,
    autoErradas: comps.filter((x) => x.c?.pasariaSola && x.c?.resultado === "difiere").length,
    difieren: comps.filter((x) => x.c?.resultado === "difiere").length,
    noComparables: comps.filter((x) => !x.c || x.c.resultado === "no_comparable").length,
    diferencias: comps.filter((x) => x.c?.resultado === "difiere").slice(0, 40).map((x) => ({ nit: x.tercero_nit, numero: x.f?.numeroCompleto, proveedor: x.f?.emisorNombre, pasariaSola: !!x.c.pasariaSola, diferencias: x.c.diferencias, siigo: x.c.siigoPorCuenta, propuesta: x.c.propuestaPorCuenta })),
  };
  // Estado de cada factura del archivo: ya en Siigo (y por qué vía se encontró) y las que NO se encontraron
  const { data: lst } = await db.from("documentos_causacion").select("estado,tercero_nit,fecha,total,f:propuesta->factura,c:propuesta->resultado->comparacion,m:propuesta->resultado->coincidenciaSiigo").eq("org_id", orgId).eq("tipo", "compra").in("estado", ["ya_en_siigo", "listo", "excepcion"]).order("fecha", { ascending: false }).limit(1000);
  const fila = (x: any) => ({ numero: x.f?.numeroCompleto, proveedor: x.f?.emisorNombre ?? x.tercero_nit, nit: x.tercero_nit, fecha: x.fecha, total: x.total, por: x.m?.por ?? null, resultado: x.c?.resultado ?? null });
  const yaLista = (lst ?? []).filter((x: any) => x.estado === "ya_en_siigo").map(fila);
  const noEncontradas = (lst ?? []).filter((x: any) => x.estado !== "ya_en_siigo").map((x: any) => ({ ...fila(x), estado: x.estado }));
  // Curva de umbrales con datos reales del mes (compras ya registradas en Siigo)
  const { data: rc } = await db.from("documentos_causacion").select("l:propuesta->resultado->lineas,e:propuesta->resultado->excepciones,c:propuesta->resultado->comparacion->resultado").eq("org_id", orgId).eq("tipo", "compra").eq("estado", "ya_en_siigo").limit(2000);
  const curva = curvaUmbrales((rc ?? []).map((x: any) => ({ lineas: x.l ?? [], excepciones: x.e ?? [], resultado: x.c ?? null })));
  const { count: nUmbrales } = await db.from("retefuente_umbrales").select("tercero_nit", { count: "exact", head: true }).eq("org_id", orgId);
  const { count: nUmbralesOk } = await db.from("retefuente_umbrales").select("tercero_nit", { count: "exact", head: true }).eq("org_id", orgId).eq("consistente", true);
  const { data: motivos } = await db.from("excepciones").select("motivo").eq("org_id", orgId).eq("estado", "abierta").neq("motivo", "nota_credito").limit(5000);
  const porMotivo: Record<string, number> = {};
  for (const m of motivos ?? []) porMotivo[m.motivo] = (porMotivo[m.motivo] ?? 0) + 1;

  const { data: ex } = await db.from("excepciones").select("id,motivo,detalle,opciones,documento_id,creada_en").eq("org_id", orgId).eq("estado", "abierta").neq("motivo", "nota_credito").order("creada_en", { ascending: false }).limit(60);
  const ids = [...new Set((ex ?? []).map((e) => e.documento_id).filter(Boolean))];
  const { data: docs } = ids.length ? await db.from("documentos_causacion").select("id,tercero_nit,fecha,total,propuesta->factura").eq("org_id", orgId).in("id", ids) : { data: [] as any[] };
  const info = new Map((docs ?? []).map((d: any) => [d.id, { nit: d.tercero_nit, fecha: d.fecha, total: d.total, numero: d.factura?.numeroCompleto, proveedor: d.factura?.emisorNombre }]));

  const { data: nc } = await db.from("excepciones").select("detalle,creada_en").eq("org_id", orgId).eq("estado", "abierta").eq("motivo", "nota_credito").order("creada_en", { ascending: false }).limit(100);
  return NextResponse.json({
    resumen: { borrador, listo, excepcion },
    yaEnSiigo: { ...yaEnSiigo, porNumero: yaLista.filter((x) => x.por === "numero").length, porValor: yaLista.filter((x) => x.por === "valor").length },
    yaEnSiigoLista: yaLista.slice(0, 150),
    noEncontradasEnSiigo: noEncontradas.slice(0, 150),
    curva,
    umbralesRetefuente: { total: nUmbrales ?? 0, consistentes: nUmbralesOk ?? 0 },
    porMotivo,
    excepciones: (ex ?? []).map((e) => ({ id: e.id, motivo: e.motivo, mensaje: e.detalle?.mensaje, lineaNro: e.detalle?.lineaNro, opciones: e.opciones, doc: e.documento_id ? info.get(e.documento_id) : { numero: e.detalle?.numero, nit: e.detalle?.nit } })),
    avisosNotasCredito: (nc ?? []).map((n) => n.detalle),
  });
}

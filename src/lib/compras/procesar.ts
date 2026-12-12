import type { SupabaseClient } from "@supabase/supabase-js";
import type { PoliticaImpuestos } from "../learning/politica";
import type { FacturaRecibida } from "../ingesta/recibidos";
import { buscarCompraEnSiigo, indexarComprasSiigo, type CompraSiigo } from "./buscar";
import type { UmbralRetefuente } from "../learning/retefuente";
import { cargarCondiciones, cargarContextoRetencion } from "../retencion/cargar";
import { compararConSiigo } from "./comparar";
import { resolverPendientesProcesador } from "./pendientes";
import { indiceDesdeFilas, proponerCompra } from "./proponer";

const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/**
 * Lee TODAS las filas de una consulta. Supabase/PostgREST devuelve como máximo 1.000 por petición: sin paginar,
 * la lista de compras de Siigo y las reglas llegaban cortadas (la herramienta "no veía" facturas ya registradas).
 */
export async function leerTodo<T>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, pagina = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let desde = 0; ; desde += pagina) {
    const { data, error } = await consulta(desde, desde + pagina - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data?.length ?? 0) < pagina) return out;
  }
}

/**
 * Calcula la propuesta de todas las compras en borrador/excepción de una empresa y la guarda.
 * MODO SOMBRA: no llama a Siigo; deja cada documento en 'listo', 'excepcion' o 'ya_en_siigo' con su detalle.
 */
export async function proponerComprasPendientes(db: SupabaseClient, orgId: string) {
  const { data: cfg } = await db.from("empresa_config").select("*").eq("org_id", orgId).maybeSingle();
  if (!cfg?.tipo_comprobante_fc || !cfg?.medio_pago_compras) throw new Error("Falta configurar tipo_comprobante_fc y medio_pago_compras en empresa_config");
  const { data: org } = await db.from("organizaciones").select("nit").eq("id", orgId).maybeSingle();

  const docs = await leerTodo<{ id: string; propuesta: any; tercero_nit: string | null }>((a, b) =>
    db.from("documentos_causacion").select("id,propuesta,tercero_nit").eq("org_id", orgId).eq("tipo", "compra").in("estado", ["borrador", "excepcion", "listo", "ya_en_siigo"]).order("id").range(a, b));
  if (!docs.length) { await resolverPendientesProcesador(db, orgId); return { procesados: 0, listos: 0, excepciones: 0, yaEnSiigo: 0 }; }

  const nits = [...new Set(docs.map((d) => String(d.tercero_nit ?? "")).filter(Boolean))];
  const fechas = docs.map((d) => d.propuesta?.factura?.fecha as string | undefined).filter((f): f is string => !!f).sort();
  const desdeFecha = fechas.length ? new Date(new Date(fechas[0]!).getTime() - 120 * 86_400_000).toISOString().slice(0, 10) : "2000-01-01";

  const reglas: Record<string, any>[] = [];
  const terceros = new Set<string>();
  const comprasSiigo: CompraSiigo[] = [];
  const umbralesRetefuente = new Map<string, UmbralRetefuente>();
  const responsabilidades = new Map<string, string[]>();
  for (const lote of chunk(nits, 100)) {
    reglas.push(...(await leerTodo<Record<string, any>>((a, b) => db.from("reglas_contables").select("*").eq("org_id", orgId).eq("tipo_documento", "compra").in("tercero_nit", lote).order("id").range(a, b))));
    const um = await leerTodo<any>((a, b) => db.from("retefuente_umbrales").select("*").eq("org_id", orgId).in("tercero_nit", lote).order("tercero_nit").range(a, b));
    for (const x of um) umbralesRetefuente.set(String(x.tercero_nit), { impuestoId: String(x.impuesto_id), tarifa: x.tarifa == null ? null : Number(x.tarifa), umbral: Number(x.umbral), maxNoAplicada: x.max_no_aplicada == null ? null : Number(x.max_no_aplicada), aplicadas: x.aplicadas, noAplicadas: x.no_aplicadas, violaciones: x.violaciones, consistente: !!x.consistente, motivo: x.motivo ?? null });
    const t = await leerTodo<{ nit: string; responsabilidades: any }>((a, b) => db.from("siigo_terceros").select("nit,responsabilidades").eq("org_id", orgId).in("nit", lote).order("siigo_id").range(a, b));
    for (const x of t) { terceros.add(String(x.nit)); responsabilidades.set(String(x.nit), ((x.responsabilidades as any[]) ?? []).map((r) => String(r?.code ?? ""))); }
    const d = await leerTodo<any>((a, b) => db.from("siigo_documentos").select("siigo_id,tercero_nit,fecha,total,pi:crudo->provider_invoice,items:crudo->items").eq("org_id", orgId).eq("tipo", "compra").in("tercero_nit", lote).gte("fecha", desdeFecha).order("siigo_id").range(a, b));
    for (const x of d) comprasSiigo.push({ siigoId: x.siigo_id, nit: String(x.tercero_nit), fecha: x.fecha, total: x.total == null ? null : Number(x.total), prefijo: String(x.pi?.prefix ?? ""), numero: String(x.pi?.number ?? ""), items: x.items ?? [] });
  }
  const { data: pucRows } = await db.from("siigo_puc").select("codigo,transaccional").eq("org_id", orgId).limit(5000);
  const puc = pucRows?.length ? new Map(pucRows.map((p) => [p.codigo as string, { transaccional: !!p.transaccional }])) : null;
  const indice = indiceDesdeFilas(reglas);
  const { tablas: tablasBases, mapeo: mapeoRetencion } = await cargarContextoRetencion(db, orgId);
  const condiciones = await cargarCondiciones(db, orgId, nits);
  const ixSiigo = indexarComprasSiigo(comprasSiigo);
  const usadas = new Set<string>();
  const config = {
    tipoComprobanteFc: Number(cfg.tipo_comprobante_fc), medioPagoId: Number(cfg.medio_pago_compras), umbralConfianza: Number(cfg.umbral_confianza ?? 0.9),
    minEvidencia: Number(cfg.min_evidencia ?? 5), politicaImpuestos: (cfg.politica_impuestos as PoliticaImpuestos | null) ?? null,
  };

  let listos = 0, conExcepcion = 0, yaEnSiigo = 0;
  for (const d of docs) {
    const factura = d.propuesta?.factura as FacturaRecibida | undefined;
    if (!factura) continue;
    const hallazgo = buscarCompraEnSiigo(factura, ixSiigo, usadas);
    const p = proponerCompra({ factura, indice, config, puc, tercerosSiigo: terceros, duplicados: new Set(), yaEnSiigoExterno: !!hallazgo, umbralesRetefuente, condiciones, tablasBases, mapeoRetencion, responsabilidades, nitEmpresa: org?.nit ?? undefined });
    await db.from("documentos_causacion").update({
      estado: p.estado, confianza: p.confianza, error: null,
      siigo_nombre: null,
      propuesta: {
        factura,
        resultado: { lineas: p.lineas, totalNeto: p.totalNeto, payload: p.payload, excepciones: p.excepciones, yaEnSiigo: p.yaEnSiigo,
          // Modo sombra con datos reales: lo que el motor habría propuesto vs lo que la persona registró
          coincidenciaSiigo: hallazgo ? { por: hallazgo.por, siigoId: hallazgo.compra.siigoId } : null,
          comparacion: hallazgo ? compararConSiigo(p.lineas, p.retefuenteId, p.excepciones.length > 0, hallazgo.compra.items) : null },
      },
    }).eq("id", d.id);
    await db.from("excepciones").delete().eq("documento_id", d.id).eq("estado", "abierta");
    if (p.yaEnSiigo) { yaEnSiigo++; continue; }
    if (p.excepciones.length) {
      await db.from("excepciones").insert(p.excepciones.map((x) => ({ org_id: orgId, documento_id: d.id, motivo: x.motivo, detalle: { mensaje: x.mensaje, lineaNro: x.lineaNro ?? null }, opciones: x.opciones ?? null })));
      conExcepcion++;
    } else listos++;
  }
  await resolverPendientesProcesador(db, orgId);
  return { procesados: docs.length, listos, excepciones: conExcepcion, yaEnSiigo };
}

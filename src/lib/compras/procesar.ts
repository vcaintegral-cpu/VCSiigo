import type { SupabaseClient } from "@supabase/supabase-js";
import type { PoliticaImpuestos } from "../learning/politica";
import type { FacturaRecibida } from "../ingesta/recibidos";
import { compararConSiigo } from "./comparar";
import { claveDuplicado, indiceDesdeFilas, proponerCompra } from "./proponer";

const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/**
 * Calcula la propuesta de todas las compras en borrador/excepción de una empresa y la guarda.
 * MODO SOMBRA: no llama a Siigo; deja cada documento en 'listo' o 'excepcion' con su detalle.
 */
export async function proponerComprasPendientes(db: SupabaseClient, orgId: string) {
  const { data: cfg } = await db.from("empresa_config").select("*").eq("org_id", orgId).maybeSingle();
  if (!cfg?.tipo_comprobante_fc || !cfg?.medio_pago_compras) throw new Error("Falta configurar tipo_comprobante_fc y medio_pago_compras en empresa_config");
  const { data: org } = await db.from("organizaciones").select("nit").eq("id", orgId).maybeSingle();

  const { data: docs, error } = await db.from("documentos_causacion").select("id,propuesta,tercero_nit").eq("org_id", orgId).eq("tipo", "compra").in("estado", ["borrador", "excepcion", "listo", "ya_en_siigo"]);
  if (error) throw new Error(error.message);
  if (!docs?.length) return { procesados: 0, listos: 0, excepciones: 0 };

  const nits = [...new Set(docs.map((d) => String(d.tercero_nit ?? "")).filter(Boolean))];
  const reglas: Record<string, any>[] = [];
  const terceros = new Set<string>();
  const duplicados = new Set<string>();
  const enSiigo = new Map<string, any[]>(); // claveDuplicado → líneas de la compra ya registrada
  for (const lote of chunk(nits, 150)) {
    const r = await db.from("reglas_contables").select("*").eq("org_id", orgId).eq("tipo_documento", "compra").in("tercero_nit", lote);
    reglas.push(...(r.data ?? []));
    const t = await db.from("siigo_terceros").select("nit").eq("org_id", orgId).in("nit", lote);
    for (const x of t.data ?? []) terceros.add(String(x.nit));
    const d = await db.from("siigo_documentos").select("tercero_nit,pi:crudo->provider_invoice,items:crudo->items").eq("org_id", orgId).eq("tipo", "compra").in("tercero_nit", lote);
    for (const x of (d.data ?? []) as any[]) if (x.pi?.number) { const k = claveDuplicado(String(x.tercero_nit), String(x.pi.prefix ?? ""), String(x.pi.number)); duplicados.add(k); enSiigo.set(k, x.items ?? []); }
  }
  const { data: pucRows } = await db.from("siigo_puc").select("codigo,transaccional").eq("org_id", orgId);
  const puc = pucRows?.length ? new Map(pucRows.map((p) => [p.codigo as string, { transaccional: !!p.transaccional }])) : null;
  const indice = indiceDesdeFilas(reglas);
  const config = {
    tipoComprobanteFc: Number(cfg.tipo_comprobante_fc), medioPagoId: Number(cfg.medio_pago_compras), umbralConfianza: Number(cfg.umbral_confianza ?? 0.9),
    minEvidencia: Number(cfg.min_evidencia ?? 5), politicaImpuestos: (cfg.politica_impuestos as PoliticaImpuestos | null) ?? null,
  };

  let listos = 0, conExcepcion = 0, yaEnSiigo = 0;
  for (const d of docs) {
    const factura = (d.propuesta as any)?.factura as FacturaRecibida | undefined;
    if (!factura) continue;
    const p = proponerCompra({ factura, indice, config, puc, tercerosSiigo: terceros, duplicados, nitEmpresa: org?.nit ?? undefined });
    // un documento ya cargado no se compara contra sí mismo: si el duplicado es él mismo (misma compra ya en Siigo) sigue siendo duplicado.
    await db.from("documentos_causacion").update({
      estado: p.estado, confianza: p.confianza, error: null,
      propuesta: {
        factura,
        resultado: { lineas: p.lineas, totalNeto: p.totalNeto, payload: p.payload, excepciones: p.excepciones, yaEnSiigo: p.yaEnSiigo,
          // Modo sombra con datos reales: lo que el motor habría propuesto vs lo que la persona registró
          comparacion: p.yaEnSiigo ? compararConSiigo(p.lineas, p.retefuenteId, p.excepciones.length > 0, enSiigo.get(claveDuplicado(factura.emisorNit, factura.prefijo, factura.numero))) : null },
      },
    }).eq("id", d.id);
    await db.from("excepciones").delete().eq("documento_id", d.id).eq("estado", "abierta");
    if (p.yaEnSiigo) { yaEnSiigo++; continue; }
    if (p.excepciones.length) {
      await db.from("excepciones").insert(p.excepciones.map((x) => ({ org_id: orgId, documento_id: d.id, motivo: x.motivo, detalle: { mensaje: x.mensaje, lineaNro: x.lineaNro ?? null }, opciones: x.opciones ?? null })));
      conExcepcion++;
    } else listos++;
  }
  return { procesados: docs.length, listos, excepciones: conExcepcion, yaEnSiigo };
}

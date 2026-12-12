import type { SupabaseClient } from "@supabase/supabase-js";
import { leerTodo } from "../compras/procesar";
import { TABLA_2026, TABLA_2026_SUSPENSION_572 } from "./bases-2026";
import { TABLAS_HISTORICAS } from "./bases-historicas";
import type { Condicion, ConceptoBase, MapeoRetencion, TablaBases } from "./tipos";

type Obj = Record<string, any>;

/** Sugerencia del concepto de la tabla para un impuesto de retefuente de Siigo, por nombre y tarifa. Solo sugiere: la persona lo confirma. */
export function sugerirConcepto(nombre: string, tarifa: number | null): string | null {
  const n = nombre.toLowerCase();
  if (tarifa == null) return null;
  if (/compra/.test(n)) return tarifa === 2.5 ? "compras_generales_declarantes" : tarifa === 3.5 ? "compras_generales_no_declarantes" : null;
  if (/servicio/.test(n)) return tarifa === 4 ? "servicios_generales_declarantes" : tarifa === 6 ? "servicios_generales_no_declarantes" : null; // 1 %, 2 %, 3,5 %: ambiguos
  if (/honorario|comisi/.test(n)) return tarifa === 11 ? "honorarios_personas_juridicas" : tarifa === 10 ? "honorarios_no_declarantes" : null;
  if (/arrendamiento/.test(n)) return tarifa === 4 ? "arrendamiento_muebles" : tarifa === 3.5 ? "arrendamiento_inmuebles_declarantes" : null;
  if (/combustible/.test(n)) return tarifa === 0.1 ? "combustibles" : null;
  return null;
}

/**
 * Conceptos de la tabla general que tienen una tarifa dada (declarante o no declarante): ayuda a elegir el concepto de un impuesto de Siigo
 * cuando solo se conoce el porcentaje (p. ej. "Servicios 2 %": vigilancia y aseo, salud IPS o construcción).
 */
export function candidatosPorTarifa(tablas: TablaBases[], tarifa: number | null): { id: string; concepto: string; base_uvt: number }[] {
  if (tarifa == null || !tablas.length) return [];
  const general = [...tablas].sort((a, b) => b.concepts.length - a.concepts.length)[0]!;
  return general.concepts.filter((c) => c.tarifa_declarante === tarifa || c.tarifa_no_declarante === tarifa).map((c) => ({ id: c.id, concepto: c.concepto, base_uvt: c.base_uvt }));
}

const aTabla = (r: Obj): TablaBases => ({ id: r.id, year: r.year, valid_from: String(r.valid_from).slice(0, 10), valid_to: r.valid_to ? String(r.valid_to).slice(0, 10) : null, uvt: Number(r.uvt), concepts: r.concepts as ConceptoBase[], source: r.source });

export async function cargarContextoRetencion(db: SupabaseClient, orgId: string): Promise<{ tablas: TablaBases[]; mapeo: MapeoRetencion }> {
  const { data: t } = await db.from("retencion_tablas").select("*").eq("org_id", orgId);
  const { data: m } = await db.from("retencion_mapeo").select("*").eq("org_id", orgId).limit(5000);
  const mapeo: MapeoRetencion = new Map((m ?? []).map((x) => [String(x.impuesto_id), { conceptoId: x.concepto_id ?? null, tarifa: x.tarifa == null ? null : Number(x.tarifa) }]));
  return { tablas: (t ?? []).map(aTabla), mapeo };
}

export async function cargarCondiciones(db: SupabaseClient, orgId: string, nits: string[]): Promise<Map<string, Condicion>> {
  const out = new Map<string, Condicion>();
  for (let i = 0; i < nits.length; i += 100) {
    const filas = await leerTodo<Obj>((a, b) => db.from("condicion_retencion").select("*").eq("org_id", orgId).in("tercero_nit", nits.slice(i, i + 100)).order("tercero_nit").range(a, b));
    for (const x of filas) out.set(String(x.tercero_nit), { estado: x.estado, motivo: x.motivo, conceptoId: x.concepto_id, impuestoId: x.impuesto_id, tarifa: x.tarifa == null ? null : Number(x.tarifa), fuente: x.fuente, evidencia: x.evidencia ?? {} });
  }
  return out;
}

/** Carga inicial: tabla 2026 de la firma (con la excepción de mayo–junio) y el mapeo sugerido de los impuestos de retefuente de la empresa. Idempotente. */
/** Tablas 2024–2025 (solo compras/servicios generales) para aprender del historial. Idempotente: no pisa lo que ya exista en esa fecha. */
export async function sembrarTablasHistoricas(db: SupabaseClient, orgId: string) {
  for (const t of TABLAS_HISTORICAS) {
    await db.from("retencion_tablas").upsert({ org_id: orgId, year: t.year, valid_from: t.valid_from, valid_to: t.valid_to, uvt: t.uvt, source: t.source ?? null, concepts: t.concepts }, { onConflict: "org_id,valid_from", ignoreDuplicates: true });
  }
}

export async function sembrarRetencion(db: SupabaseClient, orgId: string) {
  await sembrarTablasHistoricas(db, orgId);
  for (const t of [TABLA_2026, TABLA_2026_SUSPENSION_572]) {
    await db.from("retencion_tablas").upsert({ org_id: orgId, year: t.year, valid_from: t.valid_from, valid_to: t.valid_to, uvt: t.uvt, source: t.source ?? null, concepts: t.concepts }, { onConflict: "org_id,valid_from", ignoreDuplicates: true });
  }
  const { data: imp } = await db.from("siigo_impuestos").select("siigo_id,nombre,tipo,porcentaje").eq("org_id", orgId).ilike("tipo", "retefuente").limit(500);
  const { data: existentes } = await db.from("retencion_mapeo").select("impuesto_id").eq("org_id", orgId).limit(5000);
  const ya = new Set((existentes ?? []).map((x) => String(x.impuesto_id)));
  const nuevos = (imp ?? []).filter((x) => !ya.has(String(x.siigo_id))).map((x) => ({ org_id: orgId, impuesto_id: String(x.siigo_id), nombre: x.nombre, tarifa: x.porcentaje, concepto_id: sugerirConcepto(String(x.nombre ?? ""), x.porcentaje == null ? null : Number(x.porcentaje)) }));
  if (nuevos.length) await db.from("retencion_mapeo").insert(nuevos);
  return { tablas: 4, impuestos: nuevos.length, sinConcepto: nuevos.filter((n) => !n.concepto_id).length };
}

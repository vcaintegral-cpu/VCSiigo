import type { UmbralRetefuente } from "../learning/retefuente";
import type { Condicion, ConceptoBase, MapeoRetencion, MotivoSinRetencion, TablaBases } from "./tipos";

/** Base mínima en pesos de un concepto en una fecha: UVT × base_uvt redondeado al múltiplo de 1.000 más cercano (art. 868 E.T.). */
export function baseMinima(tablas: TablaBases[], conceptoId: string, fecha: string): { valor: number; origen: string } | null {
  const vigentes = tablas
    .filter((t) => t.valid_from <= fecha && (!t.valid_to || fecha <= t.valid_to) && t.concepts.some((c) => c.id === conceptoId))
    .sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1)); // la que empezó más tarde manda
  const t = vigentes[0];
  if (!t) return null;
  const c = t.concepts.find((x) => x.id === conceptoId) as ConceptoBase;
  return { valor: Math.round((t.uvt * c.base_uvt) / 1000) * 1000, origen: `${t.year} desde ${t.valid_from}${t.source ? ` (${t.source})` : ""}` };
}

export type Decision =
  | { accion: "aplicar"; impuestoId: string; tarifa: number; porque: string }
  | { accion: "omitir"; porque: string }
  | { accion: "excepcion"; motivo: string; mensaje: string; opcion?: { impuestoId: string; tarifa: number | null } };

/**
 * ¿Se retiene a este proveedor en esta compra? Manda la CONDICIÓN del proveedor (confirmada o aprendida):
 *  - no_retenible → no se retiene aunque la base alcance;
 *  - retenible → se retiene solo si la base alcanza el mínimo del concepto vigente en la fecha de la factura;
 *  - desconocido o sin condición → NUNCA decide sola (excepción), salvo que el historial dé un umbral consistente y no haya tabla de bases.
 */
export function decidirRetencion(p: { condicion: Condicion | null | undefined; mapeo: MapeoRetencion; tablas: TablaBases[]; base: number; fecha: string; umbralAprendido?: UmbralRetefuente | null }): Decision {
  const c = p.condicion;
  if (c?.estado === "no_retenible") return { accion: "omitir", porque: `No retenible (${c.motivo ?? "sin motivo"}; ${c.fuente})` };

  if (c?.estado === "retenible") {
    if (!c.impuestoId) return { accion: "excepcion", motivo: "condicion_sin_impuesto", mensaje: "El proveedor es retenible pero no tiene el impuesto de retefuente definido" };
    const m = p.mapeo.get(c.impuestoId);
    const tarifa = c.tarifa ?? m?.tarifa ?? null;
    const concepto = c.conceptoId ?? m?.conceptoId ?? null;
    if (!concepto) {
      // sin concepto no hay base mínima de la tabla: solo el umbral aprendido del historial puede decidir
      const u = p.umbralAprendido;
      if (u?.consistente && tarifa != null) return p.base >= u.umbral ? { accion: "aplicar", impuestoId: c.impuestoId, tarifa, porque: `Base ≥ umbral aprendido ${u.umbral}` } : { accion: "omitir", porque: "Base bajo el umbral aprendido" };
      return { accion: "excepcion", motivo: "retefuente_sin_concepto", mensaje: `Falta asociar el impuesto ${c.impuestoId} a un concepto de la tabla de bases`, opcion: { impuestoId: c.impuestoId, tarifa } };
    }
    const bm = baseMinima(p.tablas, concepto, p.fecha);
    if (!bm) return { accion: "excepcion", motivo: "sin_base_minima", mensaje: `No hay base mínima vigente para "${concepto}" en ${p.fecha}` };
    if (tarifa == null) return { accion: "excepcion", motivo: "retefuente_sin_tarifa", mensaje: `Falta la tarifa del impuesto ${c.impuestoId}` };
    return p.base >= bm.valor
      ? { accion: "aplicar", impuestoId: c.impuestoId, tarifa, porque: `Base ${p.base} ≥ mínima ${bm.valor} (${concepto}, ${bm.origen})` }
      : { accion: "omitir", porque: `Base ${p.base} < mínima ${bm.valor} (${concepto})` };
  }
  return { accion: "excepcion", motivo: "condicion_por_confirmar", mensaje: "No se sabe si a este proveedor se le puede retener (condición tributaria sin confirmar ni evidencia suficiente en el historial)" };
}

export type ObsCondicion = { base: number; retId: string | null; fecha: string };

/**
 * Aprende la condición de un proveedor de su historial, usando la tabla de bases:
 *  - retenido con un impuesto y NUNCA omitido cuando la base alcanzaba el mínimo → retenible (≥ 3 aplicaciones);
 *  - nunca retenido en ≥ 3 compras cuya base alcanzaba el piso general → no retenible (motivo "historial", a confirmar);
 *  - cualquier otra cosa → desconocido (se confirma a mano).
 */
export function aprenderCondicion(obs: ObsCondicion[], ctx: { mapeo: MapeoRetencion; tablas: TablaBases[] }): Condicion {
  const retenidas = obs.filter((o) => o.retId && o.retId !== "mixto");
  if (retenidas.length >= 3) {
    const conteo = new Map<string, number>();
    for (const o of retenidas) conteo.set(o.retId!, (conteo.get(o.retId!) ?? 0) + 1);
    const [idTop] = [...conteo.entries()].sort((a, b) => b[1] - a[1])[0]!;
    const m = ctx.mapeo.get(idTop);
    const concepto = m?.conceptoId ?? null;
    if (obs.some((o) => o.retId === "mixto") || retenidas.length - (conteo.get(idTop) ?? 0) > retenidas.length * 0.15)
      return { estado: "desconocido", fuente: "historial", impuestoId: idTop, conceptoId: concepto, tarifa: m?.tarifa ?? null, evidencia: { documentos: obs.length, nota: "Usa varios impuestos de retefuente distintos" } };
    // Solo cuenta lo que se puede juzgar: una compra de una fecha SIN base mínima conocida para este concepto no es ni retención
    // debida ni omisión (antes se suponía "toda compra alcanza la base" y se inflaban las omisiones de 2024–2025).
    let aplicadas = 0, omitidas = 0, bajo = 0, sinTabla = 0;
    const sobreBase: { fecha: string; retenida: boolean }[] = [];
    for (const o of [...obs].sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) {
      const bm = concepto ? baseMinima(ctx.tablas, concepto, o.fecha) : null;
      if (concepto && !bm) { sinTabla++; continue; }
      const sobre = bm ? o.base >= bm.valor : o.base > 0;
      if (o.retId && sobre) { sobreBase.push({ fecha: o.fecha, retenida: true }); if (o.retId === idTop) aplicadas++; }
      else if (!o.retId && sobre) { sobreBase.push({ fecha: o.fecha, retenida: false }); omitidas++; }
      else if (o.retId === idTop && !sobre) bajo++;
    }
    // Manda el comportamiento reciente: una omisión antigua aislada no basta para dudar si las últimas compras sobre la base se retuvieron.
    const recientesOmitidas = sobreBase.slice(-5).filter((x) => !x.retenida).length;
    const tolerable = omitidas === 0 || (omitidas / (aplicadas + omitidas) <= 0.05 && recientesOmitidas === 0);
    const retenible = tolerable && aplicadas >= 3 && !!concepto;
    return { estado: retenible ? "retenible" : "desconocido", motivo: null, impuestoId: idTop, conceptoId: concepto, tarifa: m?.tarifa ?? null, fuente: "historial",
      evidencia: { aplicadasSobreBase: aplicadas, omitidasSobreBase: omitidas, retenidasBajoBase: bajo, sinBaseConocida: sinTabla, documentos: obs.length,
        nota: !concepto ? "El impuesto no está asociado a un concepto de la tabla"
          : omitidas ? (retenible ? `Retenible; ${omitidas} omisión antigua tolerada (las últimas compras sobre la base se retuvieron)` : "Hubo compras sobre la base sin retención")
          : undefined } };
  }
  // nunca (o casi nunca) retenido
  const piso = (f: string) => baseMinima(ctx.tablas, "compras_generales_declarantes", f)?.valor ?? 0;
  const sobrePiso = obs.filter((o) => !o.retId && o.base >= piso(o.fecha));
  if (retenidas.length === 0 && sobrePiso.length >= 3)
    return { estado: "no_retenible", motivo: "historial" as MotivoSinRetencion, fuente: "historial", evidencia: { omitidasSobreBase: sobrePiso.length, documentos: obs.length, nota: "Nunca se le retuvo en compras que alcanzaban la base general: confirmar el motivo" } };
  return { estado: "desconocido", fuente: "historial", evidencia: { documentos: obs.length, aplicadasSobreBase: retenidas.length, nota: "Poca evidencia" } };
}

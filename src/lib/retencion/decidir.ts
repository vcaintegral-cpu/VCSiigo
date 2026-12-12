import type { UmbralRetefuente } from "../learning/retefuente";
import type { AlternativaRetencion, Condicion, ConceptoBase, MapeoRetencion, MotivoSinRetencion, TablaBases } from "./tipos";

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
  | { accion: "excepcion"; motivo: string; mensaje: string; opcion?: { impuestoId: string; tarifa: number | null }; opciones?: { impuestoId: string; tarifa: number | null }[] };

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
    // Proveedor al que se le retiene con VARIOS conceptos (p. ej. compras y servicios): lo decide cada factura. Bajo la base más
    // pequeña de esos conceptos nunca se retiene; por encima hace falta saber de qué concepto es la factura.
    const alts = c.evidencia?.alternativas ?? [];
    if (alts.length > 1) {
      const bases = alts.map((a) => (a.conceptoId ? baseMinima(p.tablas, a.conceptoId, p.fecha)?.valor ?? null : null));
      if (bases.every((x): x is number => x != null) && p.base < Math.min(...bases)) return { accion: "omitir", porque: `Base ${p.base} < mínima de todos los conceptos con los que se le retiene (${Math.min(...bases)})` };
      return { accion: "excepcion", motivo: "retefuente_concepto_ambiguo", mensaje: `A este proveedor se le retiene con varios conceptos (${alts.map((a) => `impuesto ${a.impuestoId}${a.tarifa != null ? ` ${a.tarifa} %` : ""}`).join(" / ")}): indique cuál corresponde a esta factura`, opciones: alts.map((a) => ({ impuestoId: a.impuestoId, tarifa: a.tarifa })) };
    }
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
    const orden = [...conteo.entries()].sort((a, b) => b[1] - a[1]);
    const idTop = orden[0]![0];
    const m = ctx.mapeo.get(idTop);
    const concepto = m?.conceptoId ?? null;
    if (obs.some((o) => o.retId === "mixto"))
      return { estado: "desconocido", fuente: "historial", impuestoId: idTop, conceptoId: concepto, tarifa: m?.tarifa ?? null, evidencia: { documentos: obs.length, nota: "Usa varios impuestos de retefuente distintos" } };
    // Impuestos con los que se le ha retenido (≥ 2 usos y ≥ 10 % de las retenciones): cada factura puede ser de un concepto distinto.
    const alternativas: AlternativaRetencion[] = orden.filter(([, n], i) => i === 0 || (n >= 2 && n / retenidas.length >= 0.1)).map(([id, n]) => {
      const mm = ctx.mapeo.get(id);
      return { impuestoId: id, conceptoId: mm?.conceptoId ?? null, tarifa: mm?.tarifa ?? null, usos: n };
    });
    const sinConcepto = alternativas.filter((a) => !a.conceptoId);
    if (sinConcepto.length)
      return { estado: "desconocido", fuente: "historial", impuestoId: idTop, conceptoId: concepto, tarifa: m?.tarifa ?? null, evidencia: { documentos: obs.length, alternativas, nota: "El impuesto no está asociado a un concepto de la tabla" } };

    // Se juzga cada factura contra la base del concepto del impuesto con que se retuvo. Una compra SIN retención solo es omisión cierta si
    // alcanzaba la base MÁS ALTA de los conceptos usados (si alcanzaba la menor pero no la mayor podía ser de otro concepto: ambigua).
    // Compras de fechas sin base conocida no son ni retención debida ni omisión.
    const baseDe = (id: string, fecha: string) => { const cid = ctx.mapeo.get(id)?.conceptoId; return cid ? baseMinima(ctx.tablas, cid, fecha)?.valor ?? null : null; };
    let aplicadas = 0, omitidas = 0, bajo = 0, sinTabla = 0, ambiguas = 0, bajoDesde: string | null = null;
    const sobreBase: { fecha: string; retenida: boolean }[] = [];
    for (const o of [...obs].sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) {
      if (o.retId) {
        const bm = baseDe(o.retId, o.fecha);
        if (bm == null) { sinTabla++; continue; }
        if (o.base >= bm) { aplicadas++; sobreBase.push({ fecha: o.fecha, retenida: true }); } else { bajo++; if (!bajoDesde || o.fecha < bajoDesde) bajoDesde = o.fecha; }
      } else {
        const bases = alternativas.map((a) => baseDe(a.impuestoId, o.fecha));
        if (bases.some((x) => x == null)) { sinTabla++; continue; }
        const mx = Math.max(...(bases as number[])), mn = Math.min(...(bases as number[]));
        if (o.base >= mx) { omitidas++; sobreBase.push({ fecha: o.fecha, retenida: false }); }
        else if (o.base >= mn) ambiguas++;
      }
    }
    // Manda el comportamiento reciente: una omisión antigua aislada no basta para dudar si las últimas compras sobre la base se retuvieron.
    const recientesOmitidas = sobreBase.slice(-5).filter((x) => !x.retenida).length;
    const tolerable = omitidas === 0 || (omitidas / (aplicadas + omitidas) <= 0.05 && recientesOmitidas === 0);
    const retenible = tolerable && aplicadas >= 3;
    return { estado: retenible ? "retenible" : "desconocido", motivo: null, impuestoId: idTop, conceptoId: concepto, tarifa: m?.tarifa ?? null, fuente: "historial",
      evidencia: { aplicadasSobreBase: aplicadas, omitidasSobreBase: omitidas, retenidasBajoBase: bajo, retenidasBajoBaseDesde: bajoDesde ?? undefined, sinBaseConocida: sinTabla, ambiguas, documentos: obs.length,
        alternativas: alternativas.length > 1 ? alternativas : undefined,
        nota: omitidas ? (retenible ? `Retenible; ${omitidas} omisión antigua tolerada (las últimas compras sobre la base se retuvieron)` : "Hubo compras sobre la base sin retención") : undefined } };
  }
  // nunca (o casi nunca) retenido
  const piso = (f: string) => baseMinima(ctx.tablas, "compras_generales_declarantes", f)?.valor ?? 0;
  const sobrePiso = obs.filter((o) => !o.retId && o.base >= piso(o.fecha));
  if (retenidas.length === 0 && sobrePiso.length >= 3)
    return { estado: "no_retenible", motivo: "historial" as MotivoSinRetencion, fuente: "historial", evidencia: { omitidasSobreBase: sobrePiso.length, documentos: obs.length, nota: "Nunca se le retuvo en compras que alcanzaban la base general: confirmar el motivo" } };
  return { estado: "desconocido", fuente: "historial", evidencia: { documentos: obs.length, aplicadasSobreBase: retenidas.length, nota: "Poca evidencia" } };
}

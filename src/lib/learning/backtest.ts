/**
 * BACKTESTING: mide qué tan bien habría acertado el motor en documentos que YA fueron contabilizados.
 * Se entrena solo con documentos anteriores a la fecha de corte y se predice la cuenta de cada línea y el
 * impuesto (id) de cada línea de IVA/retención de los documentos posteriores. Nada se envía a Siigo.
 */
import { agregarReglas, claveContextoImpuesto, claveContextoProducto } from "./aggregate";
import { lineasDeDocumento } from "./extract";
import { ivaPorPolitica, type PoliticaImpuestos } from "./politica";
import type { LineaContable, ReglaCalculada, RolLinea, TipoDocumento } from "./types";

export type DocumentoHistorico = { tipo: TipoDocumento; crudo: Record<string, any> };
export type Prediccion = { valor: string; confianza: number; evidencia: number };

const ROLES_CUENTA = new Set<RolLinea>(["gasto_costo", "ingreso", "activo"]);
const ROLES_IMPUESTO = new Set<RolLinea>(["iva", "retefuente", "reteica", "reteiva", "autorretencion", "impoconsumo"]);

export type Indice = Map<string, ReglaCalculada[]>;
export const indexarReglas = (reglas: ReglaCalculada[]): Indice => {
  const ix: Indice = new Map();
  for (const r of reglas) {
    const k = `${r.terceroNit}|${r.tipoDocumento}|${r.rolLinea}`;
    (ix.get(k) ?? ix.set(k, []).get(k)!).push(r);
  }
  return ix;
};

const mejor = (cands: ReglaCalculada[], valor: (r: ReglaCalculada) => string): Prediccion | null => {
  let b: ReglaCalculada | null = null;
  for (const r of cands) if (!b || r.confianza > b.confianza) b = r;
  return b ? { valor: valor(b), confianza: b.confianza, evidencia: b.evidenciaN } : null;
};

/** Cuenta predicha para una línea de gasto/ingreso/activo: la regla (por concepto o general) de mayor confianza. */
export function predecirCuenta(ix: Indice, l: LineaContable): Prediccion | null {
  const todas = ix.get(`${l.terceroNit}|${l.tipoDocumento}|${l.rol}`) ?? [];
  const cands = todas.filter((r) => r.concepto === "" || (l.concepto !== "" && r.concepto === l.concepto));
  return mejor(cands.filter((r) => r.cuentaPuc !== ""), (r) => r.cuentaPuc);
}

/**
 * Id de impuesto predicho para una línea de IVA o retención.
 *  0) Línea de producto con ≥2 observaciones del MISMO producto y confianza ≥ 0,6: manda (el impuesto sale de la ficha del producto).
 *  1) Evidencia PROPIA del tercero (regla general o por contexto cuenta+tarifa): se usa si tiene ≥3 observaciones y confianza ≥ 0,5.
 *  2) Si no, la mejor entre la propia y la GLOBAL de la empresa para ese contexto (un tercero nuevo o con poco historial).
 * Las reglas solo cuentan si su tarifa coincide con la de la línea (un tercero puede usar IVA 19 % y 5 % con distintos ids).
 * (Primera versión: la regla global le ganaba a la del tercero y el acierto de IVA bajó de 60 % a 57 %.)
 */
export function predecirImpuesto(ix: Indice, l: LineaContable): Prediccion | null {
  const k = (nit: string) => `${nit}|${l.tipoDocumento}|${l.rol}`;
  const tarifaOk = (r: ReglaCalculada) => r.tarifa == null || l.tarifa == null || r.tarifa === l.tarifa;
  const propias = (ix.get(k(l.terceroNit)) ?? []).filter((r) => r.concepto === "" && r.impuestoId !== "" && tarifaOk(r));
  const globales: ReglaCalculada[] = [];
  if (l.cuentaBase && l.tarifa != null) {
    for (const pref of [4, 2]) {
      const ctx = claveContextoImpuesto(pref, l.cuentaBase, l.tarifa);
      propias.push(...(ix.get(k(l.terceroNit)) ?? []).filter((r) => r.concepto === ctx && r.impuestoId !== ""));
      globales.push(...(ix.get(k("*")) ?? []).filter((r) => r.concepto === ctx && r.impuestoId !== ""));
    }
  }
  // El impuesto de una línea de producto lo define la ficha del producto: es la evidencia más específica.
  if (l.productoCodigo && l.tarifa != null) {
    const ctxP = claveContextoProducto(l.productoCodigo, l.tarifa);
    const porProducto = mejor((ix.get(k("*")) ?? []).filter((r) => r.concepto === ctxP && r.impuestoId !== ""), (r) => r.impuestoId);
    if (porProducto && porProducto.evidencia >= 2 && porProducto.confianza >= 0.6) return porProducto;
  }
  const propia = mejor(propias, (r) => r.impuestoId);
  if (propia && propia.evidencia >= 3 && propia.confianza >= 0.5) return propia;
  return mejor([...propias, ...globales], (r) => r.impuestoId);
}

type Item = { rol: RolLinea; cubierto: boolean; acierto: boolean; confianza: number };
export type ErrorFrecuente = { rol: string; cuentaBase4: string; tarifa: number | null; predicho: string; real: string; n: number };

export type ResultadoBacktest = {
  corte: string;
  documentosEntrenamiento: number;
  documentosPrueba: number;
  documentosSinLineasEvaluables: number;
  lineasEvaluadas: number;
  /** Líneas de IVA de compras cuyo impuesto fija la política de la empresa (no se predicen ni se miden). */
  lineasIvaPorPolitica: number;
  porRol: Record<string, { lineas: number; cubiertas: number; aciertos: number; precisionCubiertas: number }>;
  calibracion: { desde: number; hasta: number; lineas: number; precision: number }[];
  automatizable: { umbral: number; documentos: number; porcentajeDocumentos: number; precision: number }[];
  /** Terceros con más líneas equivocadas: dónde mirar primero para mejorar el motor. */
  peoresTerceros: { nit: string; lineas: number; errores: number }[];
  /** Los patrones de error más repetidos (qué se predijo vs qué era), para saber QUÉ aprender y no solo en quién falla. */
  erroresFrecuentes: ErrorFrecuente[];
};

const BUCKETS: [number, number][] = [[0.9, 1.01], [0.8, 0.9], [0.6, 0.8], [0.4, 0.6], [0, 0.4]];
const UMBRALES = [0.5, 0.7, 0.8, 0.9];
const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 10000) / 10000);

export function evaluarBacktest(entrenamiento: DocumentoHistorico[], prueba: DocumentoHistorico[], corte: string, politica?: PoliticaImpuestos | null): ResultadoBacktest {
  const lineasTrain = entrenamiento.flatMap((d) => lineasDeDocumento(d.tipo, d.crudo));
  const ix = indexarReglas(agregarReglas(lineasTrain, new Date(corte)));

  const porRol: ResultadoBacktest["porRol"] = {};
  const cal = BUCKETS.map(([desde, hasta]) => ({ desde, hasta, lineas: 0, aciertos: 0 }));
  const docs: Item[][] = [];
  const porTercero = new Map<string, { lineas: number; errores: number }>();
  const errores = new Map<string, ErrorFrecuente>();
  let sinEvaluables = 0, lineasEvaluadas = 0, lineasIvaPorPolitica = 0;

  for (const d of prueba) {
    const items: Item[] = [];
    for (const l of lineasDeDocumento(d.tipo, d.crudo)) {
      // El IVA de compras que fija la política no es una predicción: es una regla de la empresa.
      if (l.rol === "iva" && l.tipoDocumento === "compra" && ivaPorPolitica(politica, l.tarifa)) { lineasIvaPorPolitica++; continue; }
      let pred: Prediccion | null; let real: string;
      if (ROLES_CUENTA.has(l.rol) && l.cuenta) { pred = predecirCuenta(ix, l); real = l.cuenta; }
      else if (ROLES_IMPUESTO.has(l.rol) && l.impuestoId) { pred = predecirImpuesto(ix, l); real = l.impuestoId; }
      else continue;
      const it: Item = { rol: l.rol, cubierto: !!pred, acierto: !!pred && pred.valor === real, confianza: pred?.confianza ?? 0 };
      items.push(it);
      const pt = porTercero.get(l.terceroNit) ?? porTercero.set(l.terceroNit, { lineas: 0, errores: 0 }).get(l.terceroNit)!;
      pt.lineas++;
      if (it.cubierto && !it.acierto) {
        pt.errores++;
        const cb4 = l.cuentaBase.slice(0, 4) || "sin-cuenta";
        const key = [l.rol, cb4, l.tarifa, pred!.valor, real].join("|");
        const e = errores.get(key) ?? errores.set(key, { rol: l.rol, cuentaBase4: cb4, tarifa: l.tarifa, predicho: pred!.valor, real, n: 0 }).get(key)!;
        e.n++;
      }
      lineasEvaluadas++;
      const r = (porRol[l.rol] ??= { lineas: 0, cubiertas: 0, aciertos: 0, precisionCubiertas: 0 });
      r.lineas++; if (it.cubierto) r.cubiertas++; if (it.acierto) r.aciertos++;
      if (it.cubierto) { const b = cal.find((c) => it.confianza >= c.desde && it.confianza < c.hasta); if (b) { b.lineas++; if (it.acierto) b.aciertos++; } }
    }
    if (items.length === 0) sinEvaluables++; else docs.push(items);
  }
  for (const r of Object.values(porRol)) r.precisionCubiertas = pct(r.aciertos, r.cubiertas);

  const automatizable = UMBRALES.map((umbral) => {
    const aptos = docs.filter((it) => it.every((x) => x.cubierto && x.confianza >= umbral));
    return { umbral, documentos: aptos.length, porcentajeDocumentos: pct(aptos.length, docs.length), precision: pct(aptos.filter((it) => it.every((x) => x.acierto)).length, aptos.length) };
  });

  return {
    corte, documentosEntrenamiento: entrenamiento.length, documentosPrueba: prueba.length, documentosSinLineasEvaluables: sinEvaluables, lineasEvaluadas, lineasIvaPorPolitica,
    peoresTerceros: [...porTercero.entries()].filter(([, v]) => v.errores > 0).sort((a, b) => b[1].errores - a[1].errores).slice(0, 15).map(([nit, v]) => ({ nit, ...v })),
    erroresFrecuentes: [...errores.values()].sort((a, b) => b.n - a.n).slice(0, 25),
    porRol, calibracion: cal.map((c) => ({ desde: c.desde, hasta: Math.min(c.hasta, 1), lineas: c.lineas, precision: pct(c.aciertos, c.lineas) })), automatizable,
  };
}

/** Parte los documentos en entrenamiento (antes del corte) y prueba (desde el corte). */
export function partirPorFecha(docs: (DocumentoHistorico & { fecha: string | null })[], corte: string) {
  const entrenamiento = docs.filter((d) => d.fecha && d.fecha < corte);
  const prueba = docs.filter((d) => d.fecha && d.fecha >= corte);
  return { entrenamiento, prueba };
}

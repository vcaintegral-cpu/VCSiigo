/**
 * BACKTESTING: mide qué tan bien habría acertado el motor en documentos que YA fueron contabilizados.
 * Se entrena solo con documentos anteriores a la fecha de corte y se predice la cuenta de cada línea y el
 * impuesto (id) de cada línea de IVA/retención de los documentos posteriores. Nada se envía a Siigo.
 */
import { agregarReglas, claveContextoImpuesto } from "./aggregate";
import { lineasDeDocumento } from "./extract";
import type { LineaContable, ReglaCalculada, RolLinea, TipoDocumento } from "./types";

export type DocumentoHistorico = { tipo: TipoDocumento; crudo: Record<string, any> };
export type Prediccion = { valor: string; confianza: number };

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
  return b ? { valor: valor(b), confianza: b.confianza } : null;
};

/** Cuenta predicha para una línea de gasto/ingreso/activo: la regla (por concepto o general) de mayor confianza. */
export function predecirCuenta(ix: Indice, l: LineaContable): Prediccion | null {
  const todas = ix.get(`${l.terceroNit}|${l.tipoDocumento}|${l.rol}`) ?? [];
  const cands = todas.filter((r) => r.concepto === "" || (l.concepto !== "" && r.concepto === l.concepto));
  return mejor(cands.filter((r) => r.cuentaPuc !== ""), (r) => r.cuentaPuc);
}

/**
 * Id de impuesto predicho para una línea de IVA o retención. Candidatas (gana la de mayor confianza):
 * la regla general del tercero, la regla del tercero para ese contexto (cuenta + tarifa) y la regla global
 * de la empresa para ese contexto. Esto resuelve que existan varios impuestos con el mismo porcentaje.
 */
export function predecirImpuesto(ix: Indice, l: LineaContable): Prediccion | null {
  const k = (nit: string) => `${nit}|${l.tipoDocumento}|${l.rol}`;
  const cands = (ix.get(k(l.terceroNit)) ?? []).filter((r) => r.concepto === "" && r.impuestoId !== "");
  if (l.cuentaBase && l.tarifa != null) {
    for (const pref of [4, 2]) {
      const ctx = claveContextoImpuesto(pref, l.cuentaBase, l.tarifa);
      for (const nit of [l.terceroNit, "*"]) cands.push(...(ix.get(k(nit)) ?? []).filter((r) => r.concepto === ctx && r.impuestoId !== ""));
    }
  }
  return mejor(cands, (r) => r.impuestoId);
}

type Item = { rol: RolLinea; cubierto: boolean; acierto: boolean; confianza: number };

export type ResultadoBacktest = {
  corte: string;
  documentosEntrenamiento: number;
  documentosPrueba: number;
  documentosSinLineasEvaluables: number;
  lineasEvaluadas: number;
  porRol: Record<string, { lineas: number; cubiertas: number; aciertos: number; precisionCubiertas: number }>;
  calibracion: { desde: number; hasta: number; lineas: number; precision: number }[];
  automatizable: { umbral: number; documentos: number; porcentajeDocumentos: number; precision: number }[];
  /** Terceros con más líneas equivocadas: dónde mirar primero para mejorar el motor. */
  peoresTerceros: { nit: string; lineas: number; errores: number }[];
};

const BUCKETS: [number, number][] = [[0.9, 1.01], [0.8, 0.9], [0.6, 0.8], [0.4, 0.6], [0, 0.4]];
const UMBRALES = [0.5, 0.7, 0.8, 0.9];
const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 10000) / 10000);

export function evaluarBacktest(entrenamiento: DocumentoHistorico[], prueba: DocumentoHistorico[], corte: string): ResultadoBacktest {
  const lineasTrain = entrenamiento.flatMap((d) => lineasDeDocumento(d.tipo, d.crudo));
  const ix = indexarReglas(agregarReglas(lineasTrain, new Date(corte)));

  const porRol: ResultadoBacktest["porRol"] = {};
  const cal = BUCKETS.map(([desde, hasta]) => ({ desde, hasta, lineas: 0, aciertos: 0 }));
  const docs: Item[][] = [];
  const porTercero = new Map<string, { lineas: number; errores: number }>();
  let sinEvaluables = 0, lineasEvaluadas = 0;

  for (const d of prueba) {
    const items: Item[] = [];
    for (const l of lineasDeDocumento(d.tipo, d.crudo)) {
      let pred: Prediccion | null; let real: string;
      if (ROLES_CUENTA.has(l.rol) && l.cuenta) { pred = predecirCuenta(ix, l); real = l.cuenta; }
      else if (ROLES_IMPUESTO.has(l.rol) && l.impuestoId) { pred = predecirImpuesto(ix, l); real = l.impuestoId; }
      else continue;
      const it: Item = { rol: l.rol, cubierto: !!pred, acierto: !!pred && pred.valor === real, confianza: pred?.confianza ?? 0 };
      items.push(it);
      const pt = porTercero.get(l.terceroNit) ?? porTercero.set(l.terceroNit, { lineas: 0, errores: 0 }).get(l.terceroNit)!;
      pt.lineas++; if (it.cubierto && !it.acierto) pt.errores++;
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
    corte, documentosEntrenamiento: entrenamiento.length, documentosPrueba: prueba.length, documentosSinLineasEvaluables: sinEvaluables, lineasEvaluadas,
    peoresTerceros: [...porTercero.entries()].filter(([, v]) => v.errores > 0).sort((a, b) => b[1].errores - a[1].errores).slice(0, 15).map(([nit, v]) => ({ nit, ...v })),
    porRol, calibracion: cal.map((c) => ({ desde: c.desde, hasta: Math.min(c.hasta, 1), lineas: c.lineas, precision: pct(c.aciertos, c.lineas) })), automatizable,
  };
}

/** Parte los documentos en entrenamiento (antes del corte) y prueba (desde el corte). */
export function partirPorFecha(docs: (DocumentoHistorico & { fecha: string | null })[], corte: string) {
  const entrenamiento = docs.filter((d) => d.fecha && d.fecha < corte);
  const prueba = docs.filter((d) => d.fecha && d.fecha >= corte);
  return { entrenamiento, prueba };
}

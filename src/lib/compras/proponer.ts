/**
 * PROPUESTA DE CAUSACIÓN DE UNA COMPRA (modo sombra: nada se envía a Siigo).
 * Entrada: una factura del RECIBIDOS + lo aprendido del historial del proveedor + la configuración de la empresa.
 * Salida: el POST /v1/purchases propuesto y la lista de excepciones que impiden causarla sin una persona.
 * Principio: si algo no es claro, EXCEPCIÓN con opciones de un clic; nunca se adivina.
 */
import { indexarReglas, predecirCuenta, type Indice } from "../learning/backtest";
import { ivaPorPolitica, type PoliticaImpuestos } from "../learning/politica";
import { normalizarConcepto } from "../learning/puc";
import type { LineaContable, ReglaCalculada } from "../learning/types";
import { validarFacturaRecibida, type FacturaRecibida } from "../ingesta/recibidos";
import type { UmbralRetefuente } from "../learning/retefuente";
import { decidirRetencion } from "../retencion/decidir";
import { MOTIVO_LABEL, SUGERENCIA_POR_RESPONSABILIDAD, type Condicion, type MapeoRetencion, type TablaBases } from "../retencion/tipos";
import { normalizeInvoiceNumber, round2 } from "../util/parse";

/** Clave para detectar duplicados: proveedor + prefijo y número de su factura, sin separadores (FE-1234 = FE1234). */
export const claveDuplicado = (nit: string, prefijo: string, numero: string) => `${nit}|${normalizeInvoiceNumber(`${prefijo}${numero}`)}`;

export type ConfigCompras = {
  tipoComprobanteFc: number;          // GET /v1/document-types?type=FC (p. ej. 16306 "Compra", consecutivo FC-1-n)
  medioPagoId: number;                // medio de pago por defecto (p. ej. 3850 "Crédito proveedores")
  umbralConfianza: number;            // p. ej. 0.9
  minEvidencia: number;               // p. ej. 5 observaciones
  politicaImpuestos: PoliticaImpuestos | null;
};

export type Opcion = { valor: string; confianza: number; evidencia: number };
export type ExcepcionCompra = { motivo: string; mensaje: string; lineaNro?: number; opciones?: Opcion[] };

export type EntradaPropuesta = {
  factura: FacturaRecibida;
  indice: Indice;
  config: ConfigCompras;
  puc: Map<string, { transaccional: boolean }> | null; // null = aún no se ha cargado el plan de cuentas
  tercerosSiigo: Set<string>;                          // NIT (sin DV) que ya existen en Siigo
  duplicados: Set<string>;                             // claveDuplicado(...) de las compras ya registradas en Siigo
  nitEmpresa?: string;
  /** La factura ya fue ubicada en Siigo por otra vía (p. ej. por valor y fecha cuando la persona no digitó el número del proveedor). */
  yaEnSiigoExterno?: boolean;
  /** Cuándo se aplica la retefuente de cada proveedor según su base (aprendido del historial). */
  umbralesRetefuente?: Map<string, UmbralRetefuente>;
  /** Condición tributaria del proveedor (¿se le puede retener?), tablas de bases mínimas y mapeo impuesto→concepto. */
  condiciones?: Map<string, Condicion>;
  tablasBases?: TablaBases[];
  mapeoRetencion?: MapeoRetencion;
  /** Responsabilidades fiscales del proveedor en Siigo (O-13, O-15, O-47...): solo se muestran como pista. */
  responsabilidades?: Map<string, string[]>;
};

export type LineaPropuesta = { nro: number; descripcion: string; cuenta: string | null; confianzaCuenta: number | null; /** mejor cuenta aprendida aunque no supere el umbral (para medir en modo sombra) */ cuentaSugerida: string | null; confianzaSugerida: number | null; evidenciaSugerida: number | null; iva: { id: string; tarifa: number } | null; base: number };
export type Propuesta = {
  /** "ya_en_siigo": el proveedor + prefijo/número ya está registrado en Siigo; no es una excepción, es material de comparación. */
  estado: "listo" | "excepcion" | "ya_en_siigo";
  yaEnSiigo: boolean;
  retefuenteId: string | null;
  confianza: number;
  excepciones: ExcepcionCompra[];
  lineas: LineaPropuesta[];
  totalNeto: number | null;
  payload: Record<string, any> | null;
};

const decimales = (n: number) => { const s = String(n); return s.includes(".") ? s.split(".")[1]!.length : 0; };

/** Cuentas candidatas (mejores 3) de un proveedor para una línea: opciones de un clic cuando la confianza no alcanza. */
export function candidatasCuenta(ix: Indice, nit: string, concepto: string): Opcion[] {
  const todas = (ix.get(`${nit}|compra|gasto_costo`) ?? []).filter((r) => r.cuentaPuc !== "" && (r.concepto === "" || r.concepto === concepto));
  const mejorPorCuenta = new Map<string, ReglaCalculada>();
  for (const r of todas) { const p = mejorPorCuenta.get(r.cuentaPuc); if (!p || r.confianza > p.confianza) mejorPorCuenta.set(r.cuentaPuc, r); }
  return [...mejorPorCuenta.values()].sort((a, b) => b.confianza - a.confianza).slice(0, 3).map((r) => ({ valor: r.cuentaPuc, confianza: r.confianza, evidencia: r.evidenciaN }));
}

export function proponerCompra(e: EntradaPropuesta): Propuesta {
  const { factura: f, indice, config } = e;
  const ex: ExcepcionCompra[] = [];
  const vacia = (estado: Propuesta["estado"] = "excepcion"): Propuesta => ({ estado, yaEnSiigo: false, retefuenteId: null, confianza: 0, excepciones: ex, lineas: [], totalNeto: null, payload: null });

  // 1) Controles del documento
  // "vencimiento_anterior" es un defecto del documento, no impide causarlo: se usa la fecha de la factura como vencimiento.
  for (const p of validarFacturaRecibida(f, { nitEmpresa: e.nitEmpresa })) if (p.codigo !== "vencimiento_anterior") ex.push({ motivo: p.codigo, mensaje: p.mensaje });
  if (f.esNotaCredito) return vacia();
  if (!f.lineas.length) return vacia();
  const yaEnSiigo = !!e.yaEnSiigoExterno || e.duplicados.has(claveDuplicado(f.emisorNit, f.prefijo, f.numero));
  if (!e.tercerosSiigo.has(f.emisorNit)) ex.push({ motivo: "tercero_inexistente", mensaje: `El proveedor ${f.emisorNit} (${f.emisorNombre}) no existe en Siigo` });
  if (f.moneda && f.moneda !== "COP") ex.push({ motivo: "moneda_extranjera", mensaje: `Moneda ${f.moneda}: requiere revisión` });
  if (f.reteIva !== 0 || f.reteIca !== 0 || f.reteRenta !== 0) ex.push({ motivo: "retencion_declarada", mensaje: "El documento declara retenciones (ReteIVA/ReteICA/Rete renta): requiere revisión" });
  if (f.anticipos !== 0 || f.descuentoGlobal !== 0 || f.recargoGlobal !== 0) ex.push({ motivo: "ajustes_globales", mensaje: "Anticipos, descuento o recargo global: requiere revisión" });

  // 2) Línea por línea: cuenta, IVA
  const lineas: LineaPropuesta[] = [];
  let sumaBase = 0, sumaIva = 0;
  for (const l of f.lineas) {
    const concepto = normalizarConcepto(l.descripcion);
    const base = round2(l.cantidad * l.precioUnitario);
    if (Math.abs(base - l.subtotal) > 1) ex.push({ motivo: "linea_no_cuadra", lineaNro: l.nro, mensaje: `Cantidad × precio = ${base} y el subtotal de la línea dice ${l.subtotal}` });
    if (decimales(l.cantidad) > 2) ex.push({ motivo: "cantidad_decimales", lineaNro: l.nro, mensaje: "Siigo admite máximo 2 decimales en la cantidad" });
    if (l.descuento !== 0 || l.recargo !== 0) ex.push({ motivo: "descuento_linea", lineaNro: l.nro, mensaje: "Descuento o recargo en la línea: requiere revisión" });
    if (l.inc !== 0) ex.push({ motivo: "inc", lineaNro: l.nro, mensaje: "Impoconsumo (INC) en la línea: requiere revisión" });

    // cuenta contable por precedente del proveedor
    const lc = { terceroNit: f.emisorNit, tipoDocumento: "compra", rol: "gasto_costo", concepto, cuenta: "", naturaleza: "D", valor: base, fecha: f.fecha, tarifa: null, impuestoId: null, cuentaBase: "", productoCodigo: "", centroCosto: null } as LineaContable;
    const pred = predecirCuenta(indice, lc);
    const cands = candidatasCuenta(indice, f.emisorNit, concepto);
    let cuenta: string | null = null, confCuenta: number | null = null, cuentaSug: string | null = null, confSug: number | null = null, evidSug: number | null = null;
    if (!pred) {
      // Un proveedor con impuestos aprendidos pero sin cuentas compra PRODUCTOS (inventario): la línea de Siigo es de tipo Product, no Account.
      const esDeProductos = (indice.get(`${f.emisorNit}|compra|iva`) ?? []).length > 0;
      ex.push(esDeProductos
        ? { motivo: "proveedor_de_productos", lineaNro: l.nro, mensaje: `${f.emisorNit} suele facturar productos de inventario: hay que escoger el producto en Siigo (aún no se propone)` }
        : { motivo: "sin_precedente", lineaNro: l.nro, mensaje: `Sin historial de cuentas para ${f.emisorNit}`, opciones: cands });
    }
    else {
      const evid = cands.find((c) => c.valor === pred.valor)?.evidencia ?? 0;
      cuentaSug = pred.valor; confSug = pred.confianza; evidSug = evid;
      if (pred.confianza < config.umbralConfianza || evid < config.minEvidencia) {
        ex.push({ motivo: "baja_confianza", lineaNro: l.nro, mensaje: `Cuenta ${pred.valor} con confianza ${pred.confianza} y ${evid} observaciones`, opciones: cands });
      } else if (e.puc && !e.puc.get(pred.valor)?.transaccional) {
        ex.push({ motivo: "cuenta_invalida", lineaNro: l.nro, mensaje: `La cuenta ${pred.valor} no existe o no es transaccional en el plan de cuentas` });
      } else { cuenta = pred.valor; confCuenta = pred.confianza; }
    }

    // IVA por política de la empresa (tarifa del documento)
    let iva: LineaPropuesta["iva"] = null;
    let ivaCalc = 0;
    if (l.iva > 0 || (l.porcIva ?? 0) > 0) {
      const tarifa = l.porcIva ?? f.tarifaIva ?? null;
      const id = ivaPorPolitica(config.politicaImpuestos, tarifa);
      if (!id || tarifa == null) ex.push({ motivo: "iva_sin_politica", lineaNro: l.nro, mensaje: `No hay impuesto configurado para la tarifa de IVA ${tarifa ?? "desconocida"} %` });
      else {
        iva = { id, tarifa };
        ivaCalc = round2((base * tarifa) / 100);
        if (Math.abs(ivaCalc - l.iva) > 1) ex.push({ motivo: "iva_difiere", lineaNro: l.nro, mensaje: `IVA calculado ${ivaCalc} vs documento ${l.iva}` });
      }
    }
    lineas.push({ nro: l.nro, descripcion: l.descripcion, cuenta, confianzaCuenta: confCuenta, cuentaSugerida: cuentaSug, confianzaSugerida: confSug, evidenciaSugerida: evidSug, iva, base });
    sumaBase += base; sumaIva += ivaCalc;
  }
  sumaBase = round2(sumaBase); sumaIva = round2(sumaIva);
  if (Math.abs(round2(sumaBase + sumaIva) - f.total) > 1 && f.inc === 0) ex.push({ motivo: "total_no_cuadra", mensaje: `Base + IVA = ${round2(sumaBase + sumaIva)} y el total del documento dice ${f.total}` });

  // 3) Retefuente. Primero la regla por BASE aprendida del proveedor; si no hay evidencia suficiente, el precedente simple.
  let retId: string | null = null, retTarifa = 0;
  const retConf = 1;
  const u = e.umbralesRetefuente?.get(f.emisorNit);
  const cond = e.condiciones?.get(f.emisorNit);
  const pista = (() => {
    const m = (e.responsabilidades?.get(f.emisorNit) ?? []).map((c) => SUGERENCIA_POR_RESPONSABILIDAD[c]).filter(Boolean);
    return m.length ? ` Pista: en Siigo figura como ${[...new Set(m)].map((x) => MOTIVO_LABEL[x!]).join(", ")} (suele no retenerse).` : "";
  })();
  const tienePrecedenteRet = (indice.get(`${f.emisorNit}|compra|retefuente`) ?? []).length > 0;
  if (e.tablasBases?.length && (cond || tienePrecedenteRet || u)) {
    // Manda la CONDICIÓN del proveedor y la base mínima de la tabla vigente en la fecha de la factura.
    const dec = decidirRetencion({ condicion: cond, mapeo: e.mapeoRetencion ?? new Map(), tablas: e.tablasBases, base: sumaBase, fecha: f.fecha, umbralAprendido: u });
    if (dec.accion === "aplicar") { retId = dec.impuestoId; retTarifa = dec.tarifa; }
    else if (dec.accion === "excepcion") ex.push({ motivo: dec.motivo, mensaje: dec.mensaje + pista, opciones: dec.opciones ? dec.opciones.map((o) => ({ valor: o.impuestoId, confianza: 0.5, evidencia: 0 })) : dec.opcion ? [{ valor: dec.opcion.impuestoId, confianza: 0.5, evidencia: 0 }] : undefined });
  } else if (u) {
    if (!u.consistente) ex.push({ motivo: "retefuente_inconsistente", mensaje: `El historial de retefuente de este proveedor se contradice (${u.motivo})`, opciones: [{ valor: u.impuestoId, confianza: 0, evidencia: u.aplicadas }] });
    else if (sumaBase >= u.umbral) {
      if (u.tarifa == null) ex.push({ motivo: "retefuente_sin_tarifa", mensaje: `Falta la tarifa del impuesto ${u.impuestoId}` });
      else { retId = u.impuestoId; retTarifa = u.tarifa; }
    } else if (u.maxNoAplicada != null && sumaBase <= u.maxNoAplicada) { /* por debajo de la base: sin retención */ }
    else ex.push({ motivo: "retefuente_zona_gris", mensaje: `Base ${sumaBase}: entre ${u.maxNoAplicada} (se omitió) y ${u.umbral} (se aplicó)`, opciones: [{ valor: u.impuestoId, confianza: 0.5, evidencia: u.aplicadas }] });
  } else {
    const reglasRet = (indice.get(`${f.emisorNit}|compra|retefuente`) ?? []).filter((r) => r.concepto === "" && r.impuestoId !== "");
    const mejorRet = [...reglasRet].sort((a, b) => b.confianza - a.confianza)[0];
    // Sin umbral aprendido NUNCA se aplica sola: la confianza de esta regla mide qué impuesto se usó CUANDO se aplicó,
    // no con qué frecuencia se aplicó (un proveedor con 20 retenciones y 40 facturas sin ella parecería "siempre").
    if (mejorRet) {
      ex.push({
        motivo: mejorRet.confianza >= 0.5 ? "retefuente_por_confirmar" : "retefuente_posible",
        mensaje: `Este proveedor ha tenido retefuente (impuesto ${mejorRet.impuestoId}, ${mejorRet.tarifa ?? "?"} %) y no hay evidencia suficiente de cuándo se aplica (¿falta reconstruir las reglas?)`,
        opciones: [{ valor: mejorRet.impuestoId, confianza: mejorRet.confianza, evidencia: mejorRet.evidenciaN }],
      });
    }
  }
  const retefuente = retId ? round2((sumaBase * retTarifa) / 100) : 0;
  const totalNeto = round2(sumaBase + sumaIva - retefuente);

  const confianza = Math.min(1, ...lineas.map((l) => l.confianzaCuenta ?? 0), retConf);
  const base = { yaEnSiigo, retefuenteId: retId, lineas, totalNeto };
  if (ex.length) return { ...base, estado: yaEnSiigo ? "ya_en_siigo" : "excepcion", confianza: lineas.some((l) => l.confianzaCuenta == null) ? 0 : confianza, excepciones: ex, payload: null };

  const payload = {
    document: { id: config.tipoComprobanteFc },
    date: f.fecha,
    supplier: { identification: f.emisorNit, branch_office: 0 },
    provider_invoice: { prefix: f.prefijo, number: f.numero },
    observations: `CUFE: ${f.cufe}`.slice(0, 4000),
    items: f.lineas.map((l, i) => ({
      type: "Account", code: lineas[i]!.cuenta, description: l.descripcion.slice(0, 250), quantity: l.cantidad, price: l.precioUnitario,
      taxes: [...(lineas[i]!.iva ? [{ id: Number(lineas[i]!.iva!.id) }] : []), ...(retId ? [{ id: Number(retId) }] : [])],
    })),
    payments: [{ id: config.medioPagoId, value: totalNeto, due_date: f.fechaVencimiento && f.fechaVencimiento >= f.fecha ? f.fechaVencimiento : f.fecha }],
  };
  return { ...base, estado: yaEnSiigo ? "ya_en_siigo" : "listo", confianza, excepciones: [], payload };
}

/** Convierte filas de reglas_contables (BD) al índice que usa el predictor. */
export function indiceDesdeFilas(filas: Record<string, any>[]): Indice {
  return indexarReglas(filas.map((r) => ({
    terceroNit: r.tercero_nit, tipoDocumento: r.tipo_documento, rolLinea: r.rol_linea, concepto: r.concepto ?? "", cuentaPuc: r.cuenta_puc ?? "",
    naturaleza: r.naturaleza, tarifa: r.tarifa == null ? null : Number(r.tarifa), impuestoId: r.impuesto_id ?? "", centroCosto: r.centro_costo ?? null,
    evidenciaN: r.evidencia_n, totalN: r.total_n, confianza: Number(r.confianza), primeraVez: r.primera_vez ?? null, ultimaVez: r.ultima_vez ?? null,
  } as ReglaCalculada)));
}

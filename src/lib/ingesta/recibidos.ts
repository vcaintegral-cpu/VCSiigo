/**
 * Lector del Excel "RECIBIDOS" del Procesador XML FE (estructura verificada el 28-nov-2026 con un archivo real):
 *  - Hoja DOCUMENTOS (encabezado en la fila 3): una fila por factura recibida, 65 columnas (emisor, comprador, impuestos, totales...).
 *  - Hoja DETALLE DE FACTURA (encabezado en la fila 3): una fila por línea, con las columnas del documento repetidas.
 *  - Hoja PENDIENTES (encabezado en la fila 1): documentos que el procesador no pudo leer: NUMERO, CUFE, NIT EMISOR, MOTIVO DEL FALLO.
 * Se une documento y detalle por CUFE. Nada de esto se envía a Siigo: es la ENTRADA de la propuesta de causación.
 */
import type { HojaExcel } from "../excel-lector";
import { normalizeHeader, round2 } from "../util/parse";

export type LineaFactura = {
  nro: number; codigo: string; descripcion: string; unidad: string; cantidad: number; precioUnitario: number;
  subtotal: number; porcDescuento: number; descuento: number; recargo: number;
  baseIva: number; iva: number; porcIva: number | null; baseInc: number; inc: number; porcInc: number | null;
};

export type FacturaRecibida = {
  cufe: string; tipoDoc: string; esNotaCredito: boolean; prefijo: string; numero: string; numeroCompleto: string;
  fecha: string; fechaVencimiento: string; moneda: string; formaPago: string; medioPago: string; nota: string;
  emisorNit: string; emisorNombre: string; emisorNombreComercial: string; emisorRegimen: string; emisorTipoContribuyente: string;
  compradorNit: string; compradorNombre: string;
  subtotal: number; baseGravable: number; iva: number; tarifaIva: number | null; inc: number;
  reteIva: number; reteRenta: number; reteIca: number; totalImpuestos: number; total: number;
  anticipos: number; descuentoGlobal: number; recargoGlobal: number;
  lineas: LineaFactura[];
};

export type Pendiente = { numero: string; cufe: string; nitEmisor: string; motivo: string };
export type ResultadoRecibidos = { facturas: FacturaRecibida[]; pendientes: Pendiente[]; advertencias: string[] };
export type Problema = { codigo: string; mensaje: string };

type Tabla = { col: Record<string, number>; filas: unknown[][] };

/** Normaliza un encabezado. El "%" se conserva como "porc": "% IVA" y "IVA" son columnas distintas del detalle. */
const clave = (s: unknown) => normalizeHeader(String(s ?? "").replace(/%/g, " porc "));
const txt = (v: unknown) => String(v ?? "").trim();
const digitos = (v: unknown) => txt(v).replace(/\D/g, "");

/** Número con signo: acepta 1234.5, "1.234,50" y "1,234.50". */
function num(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  let s = txt(v).replace(/[^0-9,.\-]/g, "");
  if (!s) return 0;
  const neg = s.startsWith("-");
  s = s.replace(/-/g, "");
  const c = s.lastIndexOf(","), p = s.lastIndexOf(".");
  if (c >= 0 && p >= 0) s = c > p ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (c >= 0) s = /,\d{1,2}$/.test(s) && (s.match(/,/g)?.length ?? 0) === 1 ? s.replace(",", ".") : s.replace(/,/g, "");
  else if (p >= 0 && ((s.match(/\./g)?.length ?? 0) > 1 || /\.\d{3}$/.test(s))) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
}
const numOrNull = (v: unknown) => (v === null || v === undefined || txt(v) === "" ? null : num(v));

/** Fecha ISO. Los Date de Excel pueden venir corridos unas horas por zona horaria: se sumaron 12 h para quedar en el día correcto. */
function fechaISO(v: unknown): string {
  if (v instanceof Date) return new Date(v.getTime() + 12 * 3_600_000).toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 86_400_000).toISOString().slice(0, 10);
  const t = txt(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (m) return `${m[3]!.length === 2 ? "20" + m[3] : m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`; // Colombia: día/mes/año
  return "";
}

function tabla(hoja: HojaExcel, obligatorias: string[]): Tabla {
  const idx = hoja.filas.slice(0, 30).findIndex((f) => {
    const ks = new Set(f.map(clave));
    return obligatorias.every((k) => ks.has(k));
  });
  if (idx < 0) throw new Error(`La hoja "${hoja.nombre}" no tiene el encabezado esperado (${obligatorias.join(", ")})`);
  const col: Record<string, number> = {};
  hoja.filas[idx]!.forEach((c, i) => { const k = clave(c); if (k && col[k] === undefined) col[k] = i; });
  return { col, filas: hoja.filas.slice(idx + 1).filter((f) => f.some((c) => txt(c) !== "")) };
}

const hojaPor = (hojas: HojaExcel[], nombre: string) => hojas.find((h) => clave(h.nombre) === clave(nombre));

export function leerRecibidos(hojas: HojaExcel[]): ResultadoRecibidos {
  const advertencias: string[] = [];
  const hd = hojaPor(hojas, "DOCUMENTOS");
  if (!hd) throw new Error('No se encontró la hoja "DOCUMENTOS": ¿es un RECIBIDOS del Procesador XML FE?');
  const D = tabla(hd, ["cufe", "nitemisor", "totalfactura"]);
  const g = (f: unknown[], k: string) => (D.col[k] === undefined ? undefined : f[D.col[k]!]);

  const porCufe = new Map<string, FacturaRecibida>();
  for (const f of D.filas) {
    const cufe = txt(g(f, "cufe"));
    if (!cufe) { advertencias.push("Fila de DOCUMENTOS sin CUFE: se omitió"); continue; }
    const tipoDoc = txt(g(f, "tipodocemitido"));
    porCufe.set(cufe, {
      cufe, tipoDoc,
      esNotaCredito: /nota.*cr[eé]dito/i.test(tipoDoc) || txt(g(f, "codigonotacredito")) !== "",
      prefijo: txt(g(f, "prefijo")), numero: txt(g(f, "numerodefactura")), numeroCompleto: txt(g(f, "numerofacturacompleto")),
      fecha: fechaISO(g(f, "fechadefactura")), fechaVencimiento: fechaISO(g(f, "fechadevencimiento")),
      moneda: txt(g(f, "moneda")) || "COP", formaPago: txt(g(f, "formadepago")), medioPago: txt(g(f, "mediodepago")), nota: txt(g(f, "nota")),
      emisorNit: digitos(g(f, "nitemisor")), emisorNombre: txt(g(f, "razonsocialemisor")), emisorNombreComercial: txt(g(f, "nombrecomercialemisor")),
      emisorRegimen: txt(g(f, "regimenfiscalemisor")), emisorTipoContribuyente: txt(g(f, "tipocontribuyenteemisor")),
      compradorNit: digitos(g(f, "nitcomprador")), compradorNombre: txt(g(f, "nombrecomprador")),
      subtotal: num(g(f, "subtotalfactura")), baseGravable: num(g(f, "basegravableimpuestos")), iva: num(g(f, "iva")), tarifaIva: numOrNull(g(f, "tarifaiva")),
      inc: num(g(f, "inc")), reteIva: num(g(f, "reteiva")), reteRenta: num(g(f, "reterenta")), reteIca: num(g(f, "reteica")),
      totalImpuestos: num(g(f, "totalimpuestos")), total: num(g(f, "totalfactura")),
      anticipos: num(g(f, "anticipos")), descuentoGlobal: num(g(f, "descuentoglobal")), recargoGlobal: num(g(f, "recargoglobal")),
      lineas: [],
    });
  }

  const hl = hojaPor(hojas, "DETALLE DE FACTURA");
  if (!hl) advertencias.push('No se encontró la hoja "DETALLE DE FACTURA": las facturas quedan sin líneas');
  else {
    const L = tabla(hl, ["cufe", "nrolinea", "descripcion"]);
    const gl = (f: unknown[], k: string) => (L.col[k] === undefined ? undefined : f[L.col[k]!]);
    for (const f of L.filas) {
      const doc = porCufe.get(txt(gl(f, "cufe")));
      if (!doc) { advertencias.push(`Línea de detalle sin documento (CUFE ${txt(gl(f, "cufe")).slice(0, 8)}…)`); continue; }
      doc.lineas.push({
        nro: num(gl(f, "nrolinea")), codigo: txt(gl(f, "codigo")), descripcion: txt(gl(f, "descripcion")), unidad: txt(gl(f, "unidaddemedida")),
        cantidad: num(gl(f, "cantidad")), precioUnitario: num(gl(f, "preciounitario")), subtotal: num(gl(f, "subtotaldelafactura")),
        porcDescuento: num(gl(f, "porcdescuento")), descuento: num(gl(f, "descuento")), recargo: num(gl(f, "recargo")),
        baseIva: num(gl(f, "baseiva")), iva: num(gl(f, "iva")), porcIva: numOrNull(gl(f, "porciva")),
        baseInc: num(gl(f, "baseinc")), inc: num(gl(f, "inc")), porcInc: numOrNull(gl(f, "porcinc")),
      });
    }
    for (const d of porCufe.values()) d.lineas.sort((a, b) => a.nro - b.nro);
  }

  const pendientes: Pendiente[] = [];
  const hp = hojaPor(hojas, "PENDIENTES");
  if (hp) {
    try {
      const P = tabla(hp, ["numero", "cufe", "nitemisor"]);
      for (const f of P.filas) pendientes.push({ numero: txt(f[P.col["numero"]!]), cufe: txt(f[P.col["cufe"]!]), nitEmisor: digitos(f[P.col["nitemisor"]!]), motivo: txt(f[P.col["motivodelfallo"] ?? -1]) });
    } catch { /* hoja vacía */ }
  }
  return { facturas: [...porCufe.values()], pendientes, advertencias };
}

/** Controles de coherencia de una factura recibida. Devuelve los problemas que impiden causarla sin revisión humana. */
export function validarFacturaRecibida(f: FacturaRecibida, opts: { nitEmpresa?: string } = {}): Problema[] {
  const p: Problema[] = [];
  if (opts.nitEmpresa && f.compradorNit && f.compradorNit !== opts.nitEmpresa.replace(/\D/g, "")) p.push({ codigo: "comprador_distinto", mensaje: `El comprador (${f.compradorNit}) no es la empresa` });
  if (f.esNotaCredito) p.push({ codigo: "nota_credito", mensaje: "Nota crédito de proveedor: requiere tratamiento manual" });
  if (!f.lineas.length) { p.push({ codigo: "sin_lineas", mensaje: "El documento no tiene líneas de detalle" }); return p; }
  const sub = round2(f.lineas.reduce((s, l) => s + l.subtotal, 0));
  if (Math.abs(sub - f.subtotal) > 1) p.push({ codigo: "subtotal_no_cuadra", mensaje: `Las líneas suman ${sub} y el documento dice ${f.subtotal}` });
  const iva = round2(f.lineas.reduce((s, l) => s + l.iva, 0));
  if (Math.abs(iva - f.iva) > 1) p.push({ codigo: "iva_no_cuadra", mensaje: `El IVA de las líneas suma ${iva} y el documento dice ${f.iva}` });
  if (f.total <= 0) p.push({ codigo: "total_invalido", mensaje: "Total no positivo" });
  if (f.fechaVencimiento && f.fecha && f.fechaVencimiento < f.fecha) p.push({ codigo: "vencimiento_anterior", mensaje: "El vencimiento es anterior a la fecha de la factura" });
  if (!f.cufe) p.push({ codigo: "sin_cufe", mensaje: "Sin CUFE" });
  return p;
}

import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { hojasDeExcel } from "../src/lib/excel-lector";
import { leerRecibidos, validarFacturaRecibida } from "../src/lib/ingesta/recibidos";

// Encabezados reales del RECIBIDOS (estructura compartida el 28-nov-2026)
const ENC_DOC = ["TIPO DOC EMITIDO", "PREFIJO", "NUMERO DE FACTURA", "NUMERO FACTURA COMPLETO", "FECHA DE FACTURA", "CUFE", "HORA DE EMISION", "FECHA DE VENCIMIENTO", "TIPO DE OPERACION", "MONEDA", "CANTIDAD DE ITEMS", "RAZON SOCIAL EMISOR", "NOMBRE COMERCIAL EMISOR", "NIT EMISOR", "TIPO DOC EMISOR", "TIPO CONTRIBUYENTE EMISOR", "REGIMEN FISCAL EMISOR", "NOMBRE COMPRADOR", "NIT COMPRADOR", "SUBTOTAL FACTURA", "BASE GRAVABLE IMPUESTOS", "IVA", "CODIGO IVA", "TARIFA IVA", "INC", "RETE IVA", "RETE RENTA", "RETE ICA", "TOTAL IMPUESTOS", "TOTAL FACTURA", "ANTICIPOS", "DESCUENTO GLOBAL", "RECARGO GLOBAL", "FORMA DE PAGO", "MEDIO DE PAGO", "NOTA", "CODIGO NOTA CREDITO"];
const ENC_DET = ["TIPO DOC EMITIDO", "PREFIJO", "NUMERO DE FACTURA", "NUMERO FACTURA COMPLETO", "FECHA DE FACTURA", "CUFE", "NIT EMISOR", "NRO LINEA", "CODIGO", "CODIGO ESTANDAR", "DESCRIPCION", "UNIDAD DE MEDIDA", "CANTIDAD", "PRECIO UNITARIO", "SUBTOTAL DE LA FACTURA", "% DESCUENTO", "DESCUENTO", "RECARGO", "BASE IVA", "IVA", "% IVA", "BASE INC", "INC", "% INC"];

const fila = (enc: string[], v: Record<string, unknown>) => enc.map((h) => v[h] ?? null);
function libro(docs: Record<string, unknown>[], lineas: Record<string, unknown>[], pend: unknown[][] = []) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Reporte de documentos"], ["Empresa X SAS", "Periodo"], ENC_DOC, ...docs.map((d) => fila(ENC_DOC, d))]), "DOCUMENTOS");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Reporte de detalle"], ["Empresa X SAS", "Periodo"], ENC_DET, ...lineas.map((l) => fila(ENC_DET, l))]), "DETALLE DE FACTURA");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["NUMERO", "CUFE", "NIT EMISOR", "MOTIVO DEL FALLO"], ...pend]), "PENDIENTES");
  return hojasDeExcel(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

const CUFE = "a".repeat(96), CUFE2 = "b".repeat(96);
const doc = (o: Record<string, unknown> = {}) => ({ "TIPO DOC EMITIDO": "Factura electrónica", PREFIJO: "FE", "NUMERO DE FACTURA": "1234", "NUMERO FACTURA COMPLETO": "FE1234", "FECHA DE FACTURA": "2026-11-05", CUFE, "FECHA DE VENCIMIENTO": "2026-12-05",
  MONEDA: "COP", "RAZON SOCIAL EMISOR": "PROVEEDOR UNO", "NIT EMISOR": "800111222", "NIT COMPRADOR": "900470166", "SUBTOTAL FACTURA": 300000, IVA: 57000, "TARIFA IVA": 19, "RETE RENTA": 0, "TOTAL FACTURA": 357000, "FORMA DE PAGO": "Crédito", "MEDIO DE PAGO": "Transferencia", ...o });
const lin = (n: number, sub: number, iva: number, o: Record<string, unknown> = {}) => ({ CUFE, "NIT EMISOR": "800111222", "NRO LINEA": n, CODIGO: `P${n}`, DESCRIPCION: `Producto ${n}`, CANTIDAD: 1, "PRECIO UNITARIO": sub, "SUBTOTAL DE LA FACTURA": sub, "% DESCUENTO": 0, DESCUENTO: 0, "BASE IVA": sub, IVA: iva, "% IVA": 19, ...o });

describe("lector del RECIBIDOS", () => {
  it("une documentos y detalle por CUFE y distingue '% IVA' de 'IVA'", () => {
    const r = leerRecibidos(libro([doc()], [lin(1, 100000, 19000), lin(2, 200000, 38000)]));
    expect(r.facturas).toHaveLength(1);
    const f = r.facturas[0]!;
    expect(f).toMatchObject({ cufe: CUFE, prefijo: "FE", numero: "1234", fecha: "2026-11-05", emisorNit: "800111222", compradorNit: "900470166", subtotal: 300000, iva: 57000, tarifaIva: 19, total: 357000, formaPago: "Crédito" });
    expect(f.lineas).toHaveLength(2);
    expect(f.lineas[1]).toMatchObject({ nro: 2, subtotal: 200000, iva: 38000, porcIva: 19, baseIva: 200000 });
    expect(validarFacturaRecibida(f, { nitEmpresa: "900470166" })).toEqual([]);
  });

  it("detecta descuadres, comprador distinto, notas crédito y facturas sin líneas", () => {
    const r = leerRecibidos(libro([doc(), doc({ CUFE: CUFE2, "NIT COMPRADOR": "111", "TIPO DOC EMITIDO": "Nota crédito electrónica", "CODIGO NOTA CREDITO": "2" })], [lin(1, 100000, 19000)]));
    const [a, b] = r.facturas;
    expect(validarFacturaRecibida(a!).map((p) => p.codigo)).toEqual(expect.arrayContaining(["subtotal_no_cuadra", "iva_no_cuadra"]));
    const pb = validarFacturaRecibida(b!, { nitEmpresa: "900470166" }).map((p) => p.codigo);
    expect(pb).toEqual(expect.arrayContaining(["comprador_distinto", "nota_credito", "sin_lineas"]));
  });

  it("lee la hoja PENDIENTES y avisa de líneas huérfanas", () => {
    const r = leerRecibidos(libro([doc()], [lin(1, 300000, 57000), { ...lin(1, 5, 1), CUFE: "z".repeat(96) }], [["FE-99", CUFE2, "800333444", "No se pudo descargar el XML"]]));
    expect(r.pendientes).toEqual([{ numero: "FE-99", cufe: CUFE2, nitEmisor: "800333444", motivo: "No se pudo descargar el XML" }]);
    expect(r.advertencias.join()).toMatch(/sin documento/);
  });

  it("fechas dd/mm/aaaa y montos con formato colombiano", () => {
    const r = leerRecibidos(libro([doc({ "FECHA DE FACTURA": "05/11/2026", "SUBTOTAL FACTURA": "1.234.567,50", IVA: "234.567,25" })], [lin(1, 1234567.5, 234567.25)]));
    expect(r.facturas[0]).toMatchObject({ fecha: "2026-11-05", subtotal: 1234567.5, iva: 234567.25 });
  });

  it("falla con claridad si el archivo no es un RECIBIDOS", () => {
    expect(() => leerRecibidos([{ nombre: "Hoja1", filas: [["a", "b"], [1, 2]] }])).toThrow(/DOCUMENTOS/);
  });
});

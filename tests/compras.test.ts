import { describe, expect, it } from "vitest";
import { indexarReglas } from "../src/lib/learning/backtest";
import { agregarReglas } from "../src/lib/learning/aggregate";
import { lineasDeFactura } from "../src/lib/learning/extract";
import { proponerCompra, type ConfigCompras, type EntradaPropuesta } from "../src/lib/compras/proponer";
import type { FacturaRecibida, LineaFactura } from "../src/lib/ingesta/recibidos";
import { compararConSiigo } from "../src/lib/compras/comparar";

const config: ConfigCompras = { tipoComprobanteFc: 16306, medioPagoId: 3850, umbralConfianza: 0.9, minEvidencia: 5, politicaImpuestos: { iva_compras: { "19": 8977, "5": 8978 } } };

const historial = (nit: string, cuenta: string, n: number, rete?: number) => Array.from({ length: n }, (_, i) => ({
  date: `2026-0${(i % 9) + 1}-10`, supplier: { identification: nit },
  items: [{ type: "Account", code: cuenta, description: "Servicio de mantenimiento", total: 100000,
    taxes: [{ id: 8977, name: "IVA", type: "IVA", percentage: 19, value: 19000 }, ...(rete ? [{ id: rete, name: "Retefuente", type: "Retefuente", percentage: 4, value: 4000 }] : [])] }],
}));
const indiceDe = (docs: any[]) => indexarReglas(agregarReglas(docs.flatMap((d) => lineasDeFactura("compra", d)), new Date("2026-11-27")));

const linea = (o: Partial<LineaFactura> = {}): LineaFactura => ({ nro: 1, codigo: "X", descripcion: "Servicio de mantenimiento", unidad: "94", cantidad: 1, precioUnitario: 100000, subtotal: 100000, porcDescuento: 0, descuento: 0, recargo: 0, baseIva: 100000, iva: 19000, porcIva: 19, baseInc: 0, inc: 0, porcInc: null, ...o });
const factura = (nit: string, o: Partial<FacturaRecibida> = {}, lineas: LineaFactura[] = [linea()]): FacturaRecibida => ({
  cufe: "c".repeat(96), tipoDoc: "Factura electrónica", esNotaCredito: false, prefijo: "FE", numero: "1234", numeroCompleto: "FE1234", fecha: "2026-11-05", fechaVencimiento: "2026-12-05",
  moneda: "COP", formaPago: "Contado", medioPago: "Transferencia", nota: "", emisorNit: nit, emisorNombre: "PROVEEDOR", emisorNombreComercial: "", emisorRegimen: "", emisorTipoContribuyente: "",
  compradorNit: "900470166", compradorNombre: "EMPRESA", subtotal: 100000, baseGravable: 100000, iva: 19000, tarifaIva: 19, inc: 0, reteIva: 0, reteRenta: 0, reteIca: 0, totalImpuestos: 19000, total: 119000,
  anticipos: 0, descuentoGlobal: 0, recargoGlobal: 0, lineas, ...o });
const entrada = (f: FacturaRecibida, docs: any[], o: Partial<EntradaPropuesta> = {}): EntradaPropuesta => ({
  factura: f, indice: indiceDe(docs), config, puc: new Map([["51959501", { transaccional: true }], ["51352501", { transaccional: false }]]),
  tercerosSiigo: new Set([f.emisorNit]), duplicados: new Set(), nitEmpresa: "900470166", ...o });

describe("propuesta de causación de compras", () => {
  it("proveedor con historial sólido → listo, con la compra armada para Siigo (FC, Account, IVA compras, Crédito proveedores)", () => {
    const p = proponerCompra(entrada(factura("800111222"), historial("800111222", "51959501", 20)));
    expect(p.estado).toBe("listo");
    expect(p.excepciones).toEqual([]);
    expect(p.payload).toMatchObject({
      document: { id: 16306 }, date: "2026-11-05", supplier: { identification: "800111222", branch_office: 0 }, provider_invoice: { prefix: "FE", number: "1234" },
      items: [{ type: "Account", code: "51959501", quantity: 1, price: 100000, taxes: [{ id: 8977 }] }],
      payments: [{ id: 3850, value: 119000, due_date: "2026-12-05" }],
    });
    expect(p.payload!.observations).toContain("CUFE:");
  });

  it("proveedor nuevo → excepción 'sin_precedente' y nunca un payload", () => {
    const p = proponerCompra(entrada(factura("999000111"), historial("800111222", "51959501", 20)));
    expect(p.estado).toBe("excepcion");
    expect(p.excepciones[0]).toMatchObject({ motivo: "sin_precedente" });
    expect(p.payload).toBeNull();
  });

  it("poca evidencia → 'baja_confianza' con la cuenta candidata como opción de un clic", () => {
    const p = proponerCompra(entrada(factura("800111222"), historial("800111222", "51959501", 2)));
    const e = p.excepciones.find((x) => x.motivo === "baja_confianza")!;
    expect(e.opciones![0]).toMatchObject({ valor: "51959501" });
  });

  it("duplicado, tercero inexistente, cuenta no transaccional y tarifa de IVA sin política", () => {
    const h = historial("800111222", "51959501", 20);
    const dup = proponerCompra(entrada(factura("800111222"), h, { duplicados: new Set(["800111222|FE1234"]) }));
    expect(dup).toMatchObject({ yaEnSiigo: true, estado: "ya_en_siigo" }); // no es una excepción: ya está contabilizada
    expect(proponerCompra(entrada(factura("800111222"), h, { tercerosSiigo: new Set() })).excepciones.map((x) => x.motivo)).toContain("tercero_inexistente");
    expect(proponerCompra(entrada(factura("800222333"), historial("800222333", "51352501", 20))).excepciones.map((x) => x.motivo)).toContain("cuenta_invalida");
    const f = factura("800111222", { total: 107000, iva: 7000, tarifaIva: 7 }, [linea({ iva: 7000, porcIva: 7 })]);
    expect(proponerCompra(entrada(f, h)).excepciones.map((x) => x.motivo)).toContain("iva_sin_politica");
  });

  it("nota crédito de proveedor → excepción (aviso para registrar a mano), sin payload", () => {
    const p = proponerCompra(entrada(factura("800111222", { esNotaCredito: true, tipoDoc: "Nota crédito electrónica" }), historial("800111222", "51959501", 20)));
    expect(p.estado).toBe("excepcion");
    expect(p.excepciones.map((x) => x.motivo)).toContain("nota_credito");
    expect(p.payload).toBeNull();
  });

  it("controles aritméticos: la línea o el total no cuadran, descuentos y decimales de cantidad", () => {
    const h = historial("800111222", "51959501", 20);
    expect(proponerCompra(entrada(factura("800111222", { total: 150000 }), h)).excepciones.map((x) => x.motivo)).toContain("total_no_cuadra");
    expect(proponerCompra(entrada(factura("800111222"), h)).estado).toBe("listo");
    expect(proponerCompra(entrada(factura("800111222", {}, [linea({ descuento: 500 })]), h)).excepciones.map((x) => x.motivo)).toContain("descuento_linea");
    expect(proponerCompra(entrada(factura("800111222", {}, [linea({ cantidad: 1.234 })]), h)).excepciones.map((x) => x.motivo)).toContain("cantidad_decimales");
  });

  it("retefuente: se aplica si el umbral aprendido lo indica y el neto a pagar la descuenta", () => {
    const umbral = new Map([["800333444", { impuestoId: "8982", tarifa: 4, umbral: 0, maxNoAplicada: null, aplicadas: 20, noAplicadas: 0, violaciones: 0, consistente: true, motivo: null }]]);
    const p = proponerCompra({ ...entrada(factura("800333444"), historial("800333444", "51959501", 20, 8982)), umbralesRetefuente: umbral });
    expect(p.estado).toBe("listo");
    expect(p.payload!.items[0].taxes).toEqual([{ id: 8977 }, { id: 8982 }]);
    expect(p.totalNeto).toBe(115000); // 100000 + 19000 − 4000
    expect(p.payload!.payments[0].value).toBe(115000);
  });

  it("sin umbral aprendido, la retefuente NUNCA se aplica sola aunque el proveedor la haya tenido siempre", () => {
    const p = proponerCompra(entrada(factura("800333444"), historial("800333444", "51959501", 20, 8982)));
    expect(p.estado).toBe("excepcion");
    expect(p.payload).toBeNull();
  });

  it("retefuente con poca evidencia → se pide confirmar, no se aplica sola", () => {
    const p = proponerCompra(entrada(factura("800333444"), historial("800333444", "51959501", 20, 8982).map((d, i) => (i < 12 ? { ...d, items: [{ ...d.items[0], taxes: [d.items[0].taxes[0]] }] } : d))));
    expect(p.excepciones.map((x) => x.motivo)).toContain("retefuente_por_confirmar");
  });
});

describe("modo sombra con datos reales: comparar con lo ya registrado en Siigo", () => {
  const h = historial("800111222", "51959501", 20);
  const real = (code: string, price = 100000, taxes: any[] = []) => [{ type: "Account", code, price, quantity: 1, taxes }];

  it("coincide cuando la cuenta y los valores son los mismos y el motor habría pasado solo", () => {
    const p = proponerCompra(entrada(factura("800111222"), h, { duplicados: new Set(["800111222|FE1234"]) }));
    const c = compararConSiigo(p.lineas, p.retefuenteId, p.excepciones.length > 0, real("51959501"));
    expect(c).toMatchObject({ resultado: "coincide", autoCorrecto: true, diferencias: [] });
  });
  it("difiere si la persona usó otra cuenta, y lo dice", () => {
    const p = proponerCompra(entrada(factura("800111222"), h));
    const c = compararConSiigo(p.lineas, p.retefuenteId, p.excepciones.length > 0, real("51352501"));
    expect(c.resultado).toBe("difiere");
    expect(c.diferencias.join()).toMatch(/51352501.*51959501|51959501.*51352501/);
  });
  it("aunque la compuerta lo detuviera, mide si la cuenta SUGERIDA habría sido la correcta", () => {
    const p = proponerCompra(entrada(factura("800111222"), historial("800111222", "51959501", 3)));
    expect(p.excepciones.map((x) => x.motivo)).toContain("baja_confianza");
    const c = compararConSiigo(p.lineas, p.retefuenteId, true, real("51959501"));
    expect(c).toMatchObject({ resultado: "coincide", autoCorrecto: false }); // correcto, pero no habría pasado sola
  });
  it("compras de inventario (Product) no son comparables y el proveedor de productos se reconoce", () => {
    const p = proponerCompra(entrada(factura("800111222"), h));
    expect(compararConSiigo(p.lineas, null, false, [{ type: "Product", code: "P1", price: 1, quantity: 1 }]).resultado).toBe("no_comparable");
    // proveedor con IVA aprendido pero sin cuentas (solo líneas de producto)
    const soloProductos = Array.from({ length: 8 }, (_, i) => ({ date: `2026-0${(i % 8) + 1}-10`, supplier: { identification: "800555666" }, items: [{ type: "Product", code: "P9", description: "Cable", total: 100, taxes: [{ id: 8977, name: "IVA", type: "IVA", percentage: 19, value: 19 }] }] }));
    const q = proponerCompra(entrada(factura("800555666"), soloProductos));
    expect(q.excepciones.map((x) => x.motivo)).toContain("proveedor_de_productos");
  });
  it("detecta una retefuente que la persona aplicó y la propuesta no", () => {
    const p = proponerCompra(entrada(factura("800111222"), h));
    const c = compararConSiigo(p.lineas, p.retefuenteId, false, real("51959501", 100000, [{ id: 8982, type: "Retefuente" }]));
    expect(c.diferencias.join()).toMatch(/retefuente/i);
  });
});

import { curvaUmbrales } from "../src/lib/compras/comparar";
describe("curva de umbrales con datos reales", () => {
  const doc = (conf: number, evid: number, resultado: "coincide" | "difiere", ex: string[] = ["baja_confianza"]) => ({ excepciones: ex.map((motivo) => ({ motivo })), lineas: [{ cuentaSugerida: "5195", confianzaSugerida: conf, evidenciaSugerida: evid }], resultado });
  it("cuenta las que pasarían y cuántas quedarían mal en cada umbral", () => {
    const c = curvaUmbrales([doc(0.95, 20, "coincide", []), doc(0.85, 8, "coincide"), doc(0.75, 6, "difiere"), doc(0.6, 3, "coincide"), doc(0.95, 20, "coincide", ["retefuente_posible"])], [0.7, 0.8, 0.9]);
    expect(c.find((x) => x.umbral === 0.9)).toMatchObject({ pasan: 1, correctas: 1, equivocadas: 0 });
    expect(c.find((x) => x.umbral === 0.8)).toMatchObject({ pasan: 2, correctas: 2, equivocadas: 0 });
    expect(c.find((x) => x.umbral === 0.7)).toMatchObject({ pasan: 3, correctas: 2, equivocadas: 1 }); // la de 0,75 difiere: baja el umbral y aparece el error
  });
  it("cualquier excepción distinta de la confianza detiene la compra a cualquier umbral", () => {
    expect(curvaUmbrales([doc(0.99, 50, "coincide", ["tercero_inexistente"])], [0.5])[0]!.pasan).toBe(0);
  });
});

describe("retefuente sin evidencia suficiente: ya no calla", () => {
  it("un proveedor que la tuvo alguna vez pero con poca evidencia → 'retefuente_posible'", () => {
    const h = historial("800777888", "51959501", 20, 8982).map((d, i) => (i < 17 ? { ...d, items: [{ ...d.items[0], taxes: [d.items[0].taxes[0]] }] } : d)); // 3 de 20 con retefuente
    const p = proponerCompra(entrada(factura("800777888"), h));
    expect(p.excepciones.map((x) => x.motivo).some((m) => m.startsWith("retefuente_"))).toBe(true);
    expect(p.estado).toBe("excepcion");
  });
});

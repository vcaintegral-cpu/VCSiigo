import { describe, expect, it } from "vitest";
import { aprenderUmbral, observacionRetefuente, type ObsRetefuente, type UmbralRetefuente } from "../src/lib/learning/retefuente";
import { indexarReglas } from "../src/lib/learning/backtest";
import { agregarReglas } from "../src/lib/learning/aggregate";
import { lineasDeFactura } from "../src/lib/learning/extract";
import { proponerCompra, type ConfigCompras } from "../src/lib/compras/proponer";
import type { FacturaRecibida } from "../src/lib/ingesta/recibidos";

const o = (base: number, retId: string | null = null, tarifa: number | null = null): ObsRetefuente => ({ base, retId, tarifa });
const conRet = (base: number) => o(base, "8983", 2.5);

describe("aprender cuándo se aplica la retefuente (umbral por base)", () => {
  it("separa por base: se aplicó desde 1,4 M y nunca por debajo", () => {
    const u = aprenderUmbral([conRet(1_500_000), conRet(2_000_000), conRet(5_000_000), conRet(1_400_000), o(300_000), o(900_000), o(1_000_000)])!;
    expect(u).toMatchObject({ impuestoId: "8983", tarifa: 2.5, umbral: 1_400_000, maxNoAplicada: 1_000_000, aplicadas: 4, noAplicadas: 3, consistente: true });
  });
  it("siempre aplicada → umbral 0", () => {
    const u = aprenderUmbral([conRet(100), conRet(200), conRet(300), conRet(400), conRet(500)])!;
    expect(u).toMatchObject({ umbral: 0, maxNoAplicada: null, consistente: true });
  });
  it("contradicción (no se aplicó con bases mayores que algunas aplicadas) → inconsistente", () => {
    const u = aprenderUmbral([conRet(1_000_000), conRet(1_200_000), conRet(1_500_000), o(2_000_000), o(2_500_000), o(100_000)])!;
    expect(u.consistente).toBe(false);
    expect(u.violaciones).toBe(2);
  });
  it("varios impuestos distintos → inconsistente; poca evidencia → sin regla", () => {
    expect(aprenderUmbral([conRet(1), conRet(2), o(3, "8982", 4), o(4, "8982", 4), o(5, "8979", 11), o(0.5)])!.motivo).toBe("varios_impuestos");
    expect(aprenderUmbral([conRet(1), conRet(2), o(3)])).toBeNull();
  });
  it("lee la base y la retefuente de una compra de Siigo", () => {
    expect(observacionRetefuente({ items: [{ type: "Account", code: "5", price: 1000000, quantity: 1, taxes: [{ id: 1, type: "IVA" }, { id: 8983, type: "Retefuente", percentage: 2.5 }] }] })).toEqual({ base: 1000000, retId: "8983", tarifa: 2.5 });
    expect(observacionRetefuente({ items: [{ price: 50, quantity: 2, taxes: [{ id: 1, type: "IVA" }] }] })).toEqual({ base: 100, retId: null, tarifa: null });
    expect(observacionRetefuente({ items: [{ price: 5, quantity: 1, taxes: [{ id: 8983, type: "Retefuente" }, { id: 8982, type: "Retefuente" }] }] })!.retId).toBe("mixto");
  });
});

describe("la propuesta usa el umbral de retefuente del proveedor", () => {
  const config: ConfigCompras = { tipoComprobanteFc: 16306, medioPagoId: 3850, umbralConfianza: 0.9, minEvidencia: 5, politicaImpuestos: { iva_compras: { "19": 8977 } } };
  const hist = Array.from({ length: 20 }, (_, i) => ({ date: `2026-0${(i % 9) + 1}-10`, supplier: { identification: "800" }, items: [{ type: "Account", code: "51959501", description: "Servicio", total: 1, taxes: [{ id: 8977, type: "IVA", percentage: 19, value: 1 }] }] }));
  const indice = indexarReglas(agregarReglas(hist.flatMap((d) => lineasDeFactura("compra", d)), new Date("2026-11-27")));
  const fac = (base: number): FacturaRecibida => ({ cufe: "c".repeat(96), tipoDoc: "Factura", esNotaCredito: false, prefijo: "FE", numero: "1", numeroCompleto: "FE1", fecha: "2026-11-05", fechaVencimiento: "2026-11-05", moneda: "COP", formaPago: "", medioPago: "", nota: "", emisorNit: "800", emisorNombre: "P", emisorNombreComercial: "", emisorRegimen: "", emisorTipoContribuyente: "", compradorNit: "900", compradorNombre: "E", subtotal: base, baseGravable: base, iva: base * 0.19, tarifaIva: 19, inc: 0, reteIva: 0, reteRenta: 0, reteIca: 0, totalImpuestos: base * 0.19, total: base * 1.19, anticipos: 0, descuentoGlobal: 0, recargoGlobal: 0,
    lineas: [{ nro: 1, codigo: "", descripcion: "Servicio", unidad: "", cantidad: 1, precioUnitario: base, subtotal: base, porcDescuento: 0, descuento: 0, recargo: 0, baseIva: base, iva: base * 0.19, porcIva: 19, baseInc: 0, inc: 0, porcInc: null }] });
  const umbrales = new Map<string, UmbralRetefuente>([["800", { impuestoId: "8983", tarifa: 2.5, umbral: 1_400_000, maxNoAplicada: 1_000_000, aplicadas: 6, noAplicadas: 5, violaciones: 0, consistente: true, motivo: null }]]);
  const correr = (base: number, um = umbrales) => proponerCompra({ factura: fac(base), indice, config, puc: new Map([["51959501", { transaccional: true }]]), tercerosSiigo: new Set(["800"]), duplicados: new Set(), umbralesRetefuente: um });

  it("base sobre el umbral → aplica la retención y la descuenta del neto", () => {
    const p = correr(2_000_000);
    expect(p.estado).toBe("listo");
    expect(p.payload!.items[0].taxes).toEqual([{ id: 8977 }, { id: 8983 }]);
    expect(p.totalNeto).toBe(2_000_000 + 380_000 - 50_000);
  });
  it("base por debajo de lo que nunca la tuvo → sin retención", () => {
    const p = correr(500_000);
    expect(p.estado).toBe("listo");
    expect(p.payload!.items[0].taxes).toEqual([{ id: 8977 }]);
  });
  it("base en la zona gris → excepción con la opción de un clic", () => {
    const p = correr(1_200_000);
    expect(p.excepciones.map((x) => x.motivo)).toContain("retefuente_zona_gris");
  });
  it("historial contradictorio → excepción, nunca se aplica sola", () => {
    const p = correr(2_000_000, new Map([["800", { ...umbrales.get("800")!, consistente: false, motivo: "2 contradicciones" }]]));
    expect(p.excepciones.map((x) => x.motivo)).toContain("retefuente_inconsistente");
    expect(p.payload).toBeNull();
  });
});

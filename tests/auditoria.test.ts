import { describe, expect, it } from "vitest";
import { retencionesBajoBase } from "../src/lib/retencion/auditoria";

const tabla = { year: 2026, valid_from: "2026-01-01", valid_to: "2026-12-31", uvt: 52374, concepts: [{ id: "compras_generales_declarantes", concepto: "Compras", base_uvt: 10, tarifa_declarante: 2.5, tarifa_no_declarante: 3.5 }] } as any;
const mapeo = new Map([["8983", { conceptoId: "compras_generales_declarantes", tarifa: 2.5 }]]);
const item = (price: number, ret: boolean) => ({ price, quantity: 1, discount: 0, taxes: ret ? [{ id: 8983, type: "Retefuente", percentage: 2.5, value: price * 0.025 }] : [] });
const doc = (nombre: string, items: any[]) => ({ nombre, fecha: "2026-11-09", nit: "70550261", items });

describe("retencionesBajoBase", () => {
  it("marca la retención sobre una base menor que la mínima y no la que la alcanza", () => {
    const r = retencionesBajoBase([doc("FC-1-1", [item(7563, true)]), doc("FC-1-2", [item(600_000, true)])], { mapeo, tablas: [tabla] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ factura: "FC-1-1", base: 7563, baseMinima: 524000 });
    expect(r[0]!.retencion).toBeCloseTo(189.08, 1);
  });
  it("la base es la de las líneas con retención, no la del documento", () => {
    const r = retencionesBajoBase([doc("FC-1-3", [item(100_000, true), item(900_000, false)])], { mapeo, tablas: [tabla] });
    expect(r).toHaveLength(1);
    expect(r[0]!.base).toBe(100_000);
  });
  it("ignora impuestos sin concepto y fechas sin tabla", () => {
    const sinConcepto = retencionesBajoBase([doc("FC-1-4", [item(5000, true)])], { mapeo: new Map(), tablas: [tabla] });
    expect(sinConcepto).toHaveLength(0);
    const viejo = retencionesBajoBase([{ ...doc("FC-1-5", [item(5000, true)]), fecha: "2024-03-01" }], { mapeo, tablas: [tabla] });
    expect(viejo).toHaveLength(0);
  });
});

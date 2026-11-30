import { describe, expect, it } from "vitest";
import { forma } from "../src/lib/diagnostico";

describe("forma (redactor)", () => {
  it("oculta cifras, NIT y nombres pero conserva estructura y cuentas", () => {
    const r: any = forma([{ id: "abc-123", supplier: { identification: "900123456", name: "ACME SAS" }, total: 119000,
      items: [{ account: { code: "23359501", movement: "Credit" }, value: 119000 }, { x: 1 }] }]);
    const txt = JSON.stringify(r);
    expect(txt).not.toMatch(/900123456|ACME|119000/);
    expect(r[0].items[0].account).toEqual({ code: "23359501", movement: "Credit" });
    expect(r[0].supplier.identification).toMatch(/^<string:/);
  });
});

import { formaHoja } from "../src/lib/diagnostico";
describe("formaHoja", () => {
  it("conserva encabezados y cuentas, oculta nombres y valores", () => {
    const f = formaHoja([["EMPRESA ACME SAS", null], ["900470166", null], ["Cuenta", "Código cuenta contable", "Identificación", "Saldo inicial"], ["Auxiliar", "11100501", "1000192673", 1500000]]);
    expect(JSON.stringify(f)).not.toMatch(/ACME|900470166|1000192673|1500000/);
    expect(f[2]).toEqual(["Cuenta", "Código cuenta contable", "Identificación", "Saldo inicial"]);
    expect(f[3]).toEqual(["<string:8>", "11100501", "<string:10>", "<number>"]);
  });
});

import { enmascararCelda, formaTabla } from "../src/lib/diagnostico";
describe("estructura de Excel sin datos", () => {
  it("enmascara por tipo y nunca deja pasar valores", () => {
    expect(enmascararCelda("900123456")).toBe("<digitos:9>");
    expect(enmascararCelda("05/03/2026")).toBe("<fecha>");
    expect(enmascararCelda("ACME SAS")).toBe("<texto:8>");
    expect(enmascararCelda(1500000)).toBe("<entero>");
    expect(enmascararCelda(12.5)).toBe("<decimal>");
    expect(enmascararCelda("z".repeat(96))).toBe("<texto:96>");
    expect(enmascararCelda("0123456789abcdef".repeat(6))).toBe("<cufe>");
  });
  it("detecta el encabezado, lo conserva y enmascara títulos y datos", () => {
    const f = formaTabla([["REPORTE RECIBIDOS"], ["EMPRESA ACME SAS", null], ["900123456"],
      ["NIT emisor", "Nombre emisor", "Prefijo", "Número", "Fecha", "Total"],
      ["800111222", "PROVEEDOR UNO", "FE", 1234, "2026-03-05", 119000.5]]);
    expect(f.fila_encabezado).toBe(4);
    expect(f.encabezados).toEqual(["NIT emisor", "Nombre emisor", "Prefijo", "Número", "Fecha", "Total"]);
    const txt = JSON.stringify(f);
    expect(txt).not.toMatch(/ACME|PROVEEDOR UNO|800111222|900123456|119000/);
    expect(f.muestra[0]).toEqual(["<digitos:9>", "<texto:13>", "<texto:2>", "<entero>", "<fecha>", "<decimal>"]);
  });
});

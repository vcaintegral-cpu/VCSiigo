import { describe, expect, it } from "vitest";
import { evaluarBacktest, partirPorFecha } from "../src/lib/learning/backtest";

const compra = (nit: string, cuenta: string, fecha: string, ivaId = 8977, rete?: number) => ({
  tipo: "compra" as const, fecha,
  crudo: { date: fecha, supplier: { identification: nit }, items: [{ type: "Account", code: cuenta, description: "Servicio", total: 100,
    taxes: [{ id: ivaId, name: "IVA", type: "IVA", percentage: 19, value: 19 }, ...(rete ? [{ id: rete, name: "Retefuente", type: "Retefuente", percentage: 4, value: 4 }] : [])] }] },
});

describe("backtest", () => {
  const meses = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"].map((m) => `${m}-10`);
  const train = [
    ...meses.map((f) => compra("111", "51959501", f)),                      // A: siempre la misma cuenta
    ...meses.map((f, i) => compra("222", i % 2 ? "51959501" : "51359501", f)), // B: alterna
  ];
  const test = [
    compra("111", "51959501", "2026-09-05"),   // acierta
    compra("222", "51959501", "2026-09-06"),   // dudoso
    compra("999", "51959501", "2026-09-07"),   // tercero nuevo: sin cobertura
  ];

  it("mide cobertura y acierto de cuentas e impuestos sin ver el futuro", () => {
    const { entrenamiento, prueba } = partirPorFecha([...train, ...test], "2026-09-01");
    expect(entrenamiento).toHaveLength(10);
    expect(prueba).toHaveLength(3);
    const r = evaluarBacktest(entrenamiento, prueba, "2026-09-01");
    expect(r.porRol.gasto_costo).toMatchObject({ lineas: 3, cubiertas: 2 });
    expect(r.porRol.gasto_costo!.aciertos).toBeGreaterThanOrEqual(1);
    expect(r.porRol.iva).toMatchObject({ lineas: 3, cubiertas: 3, aciertos: 3 }); // el IVA se predice por contexto (cuenta + tarifa), también en un tercero nuevo
  });
  it("el tercero constante es automatizable a un umbral alto y el nuevo/dudoso no", () => {
    const { entrenamiento, prueba } = partirPorFecha([...train, ...test], "2026-09-01");
    const r = evaluarBacktest(entrenamiento, prueba, "2026-09-01");
    const u80 = r.automatizable.find((a) => a.umbral === 0.7)!;
    expect(u80.documentos).toBe(1); // solo el tercero 111
    expect(u80.precision).toBe(1);
    expect(u80.porcentajeDocumentos).toBeCloseTo(1 / 3, 2);
  });
  it("detecta una cuenta equivocada con alta confianza (el peor caso)", () => {
    const { entrenamiento } = partirPorFecha(train, "2026-09-01");
    const r = evaluarBacktest(entrenamiento, [compra("111", "51359501", "2026-09-05")], "2026-09-01");
    expect(r.porRol.gasto_costo).toMatchObject({ cubiertas: 1, aciertos: 0 });
    expect(r.automatizable.find((a) => a.umbral === 0.7)!.precision).toBe(0);
  });
});

describe("impuesto según el contexto (cuenta + tarifa)", () => {
  const doc = (nit: string, cuenta: string, ivaId: number, f: string) => ({
    tipo: "compra" as const, fecha: f,
    crudo: { date: f, supplier: { identification: nit }, items: [{ type: "Account", code: cuenta, description: "x", total: 100,
      taxes: [{ id: ivaId, name: "IVA", type: "IVA", percentage: 19, value: 19 }] }] },
  });
  it("elige 'IVA Gastos' para cuentas 5195 y 'IVA compras' para 6135, incluso en un tercero nuevo", () => {
    const train = [
      ...["01", "02", "03", "04", "05"].map((m, i) => doc(String(100 + i), "51959501", 41617, `2026-${m}-10`)),
      ...["01", "02", "03", "04", "05"].map((m, i) => doc(String(200 + i), "61359501", 8977, `2026-${m}-11`)),
    ];
    const test = [doc("999", "51959501", 41617, "2026-09-01"), doc("998", "61359501", 8977, "2026-09-02")];
    const r = evaluarBacktest(train, test, "2026-09-01");
    expect(r.porRol.iva).toMatchObject({ lineas: 2, cubiertas: 2, aciertos: 2 });
  });
  it("el tercero con IVA mezclado se resuelve por la cuenta y los errores quedan listados", () => {
    const train = ["01", "02", "03", "04"].flatMap((m) => [doc("111", "51959501", 41617, `2026-${m}-10`), doc("111", "61359501", 8977, `2026-${m}-11`)]);
    const r = evaluarBacktest(train, [doc("111", "51959501", 41617, "2026-09-01"), doc("111", "61359501", 41617, "2026-09-02")], "2026-09-01");
    expect(r.porRol.iva!.aciertos).toBe(1);
    expect(r.peoresTerceros[0]).toMatchObject({ nit: "111" });
  });
});

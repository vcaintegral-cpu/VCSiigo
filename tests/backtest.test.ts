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
    expect(r.porRol.iva).toMatchObject({ lineas: 3, cubiertas: 2, aciertos: 2 }); // mismo IVA en todos los documentos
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

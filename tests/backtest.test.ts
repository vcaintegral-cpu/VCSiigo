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

describe("el historial propio del tercero manda sobre la regla global", () => {
  const d = (nit: string, cuenta: string, ivaId: number, f: string, pct = 19) => ({
    tipo: "compra" as const, fecha: f,
    crudo: { date: f, supplier: { identification: nit }, items: [{ type: "Account", code: cuenta, description: "x", total: 100,
      taxes: [{ id: ivaId, name: "IVA", type: "IVA", percentage: pct, value: pct }] }] },
  });
  it("un tercero que usa un id distinto al de la empresa conserva el suyo", () => {
    const train = [
      ...["01", "02", "03", "04", "05", "06"].map((m, i) => d(`50${i}`, "51959501", 41617, `2026-${m}-10`)), // norma de la empresa
      ...["01", "02", "03", "04"].map((m) => d("777", "51959501", 41566, `2026-${m}-11`)),                 // el tercero 777 usa otro
    ];
    const r = evaluarBacktest(train, [d("777", "51959501", 41566, "2026-09-01")], "2026-09-01");
    expect(r.porRol.iva).toMatchObject({ lineas: 1, cubiertas: 1, aciertos: 1 });
  });
  it("respeta la tarifa: un tercero con IVA 19 % y 5 % no mezcla los ids", () => {
    const train = ["01", "02", "03", "04"].flatMap((m) => [d("888", "51959501", 41617, `2026-${m}-10`, 19), d("888", "51959501", 8978, `2026-${m}-11`, 5)]);
    const r = evaluarBacktest(train, [d("888", "51959501", 8978, "2026-09-01", 5)], "2026-09-01");
    expect(r.porRol.iva).toMatchObject({ aciertos: 1 });
  });
  it("lista los errores repetidos con lo que se predijo y lo que era", () => {
    const train = ["01", "02", "03", "04"].map((m) => d("111", "51959501", 41617, `2026-${m}-10`));
    const r = evaluarBacktest(train, [d("111", "51959501", 41566, "2026-09-01"), d("111", "51959501", 41566, "2026-09-02")], "2026-09-01");
    expect(r.erroresFrecuentes[0]).toMatchObject({ rol: "iva", cuentaBase4: "5195", predicho: "41617", real: "41566", n: 2 });
  });
});

describe("impuesto por producto (líneas Product sin cuenta contable)", () => {
  const prod = (nit: string, codigo: string, ivaId: number, f: string) => ({
    tipo: "compra" as const, fecha: f,
    crudo: { date: f, supplier: { identification: nit }, items: [{ type: "Product", code: codigo, description: "x", total: 100,
      taxes: [{ id: ivaId, name: "IVA", type: "IVA", percentage: 19, value: 19 }] }] },
  });
  it("un proveedor que mezcla IVA compras y IVA Servicios se resuelve por el código del producto", () => {
    const meses = ["01", "02", "03", "04", "05", "06"];
    const train = meses.flatMap((m) => [prod("901", "MOB001", 8977, `2026-${m}-05`), prod("901", "MOB002", 41566, `2026-${m}-06`)]);
    const r = evaluarBacktest(train, [prod("901", "MOB001", 8977, "2026-09-01"), prod("901", "MOB002", 41566, "2026-09-02"), prod("901", "MOB001", 8977, "2026-09-03")], "2026-09-01");
    expect(r.porRol.iva).toMatchObject({ lineas: 3, cubiertas: 3, aciertos: 3 });
  });
  it("el mismo producto comprado a un proveedor nuevo hereda su impuesto", () => {
    const train = ["01", "02", "03", "04"].map((m, i) => prod(`80${i}`, "SERV01", 41566, `2026-${m}-05`));
    const r = evaluarBacktest(train, [prod("999", "SERV01", 41566, "2026-09-01")], "2026-09-01");
    expect(r.porRol.iva).toMatchObject({ aciertos: 1 });
  });
});

describe("política de IVA de la empresa (unificar el IVA descontable)", () => {
  const doc = (nit: string, ivaId: number, f: string) => ({
    tipo: "compra" as const, fecha: f,
    crudo: { date: f, supplier: { identification: nit }, items: [{ type: "Account", code: "51959501", description: "x", total: 100,
      taxes: [{ id: ivaId, name: "IVA", type: "IVA", percentage: 19, value: 19 }] }] },
  });
  const train = ["01", "02", "03", "04", "05"].map((m) => doc("901", 8977, `2026-${m}-10`));
  const test = [doc("901", 41566, "2026-09-01"), doc("901", 41566, "2026-09-02")];
  it("sin política, un cambio de IVA cuenta como error", () => {
    expect(evaluarBacktest(train, test, "2026-09-01").porRol.iva!.aciertos).toBe(0);
  });
  it("con política el IVA no se predice ni se mide, y el documento puede pasar por la cuenta", () => {
    const r = evaluarBacktest(train, test, "2026-09-01", { iva_compras: { "19": 8977 } });
    expect(r.porRol.iva).toBeUndefined();
    expect(r.lineasIvaPorPolitica).toBe(2);
    expect(r.automatizable.find((a) => a.umbral === 0.5)).toMatchObject({ documentos: 2, precision: 1 });
  });
  it("una tarifa sin política se sigue prediciendo", () => {
    const r = evaluarBacktest(train, test, "2026-09-01", { iva_compras: { "5": 8978 } });
    expect(r.lineasIvaPorPolitica).toBe(0);
    expect(r.porRol.iva).toBeDefined();
  });
});

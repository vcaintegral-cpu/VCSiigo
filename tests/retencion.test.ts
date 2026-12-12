import { describe, expect, it } from "vitest";
import { TABLA_2026, TABLA_2026_SUSPENSION_572 } from "../src/lib/retencion/bases-2026";
import { aprenderCondicion, baseMinima, decidirRetencion } from "../src/lib/retencion/decidir";
import type { Condicion, MapeoRetencion } from "../src/lib/retencion/tipos";

const tablas = [TABLA_2026, TABLA_2026_SUSPENSION_572];
const mapeo: MapeoRetencion = new Map([
  ["8982", { conceptoId: "servicios_generales_declarantes", tarifa: 4 }],
  ["8983", { conceptoId: "compras_generales_declarantes", tarifa: 2.5 }],
  ["8979", { conceptoId: "honorarios_personas_juridicas", tarifa: 11 }],
  ["9999", { conceptoId: null, tarifa: 3 }],
]);

describe("bases mínimas (tabla 2026 de la firma, con la excepción de mayo-junio)", () => {
  it("UVT 2026 × UVT del concepto, redondeado al millar", () => {
    expect(baseMinima(tablas, "servicios_generales_declarantes", "2026-03-10")!.valor).toBe(105000);   // 2 × 52.374 = 104.748 → 105.000
    expect(baseMinima(tablas, "compras_generales_declarantes", "2026-03-10")!.valor).toBe(524000);     // 10 × 52.374 = 523.740 → 524.000
    expect(baseMinima(tablas, "honorarios_personas_juridicas", "2026-03-10")!.valor).toBe(0);
  });
  it("del 8 de mayo al 30 de junio de 2026 rigieron 27 UVT compras y 4 UVT servicios", () => {
    expect(baseMinima(tablas, "compras_generales_declarantes", "2026-06-15")!.valor).toBe(1414000);    // 27 × 52.374 = 1.414.098
    expect(baseMinima(tablas, "servicios_generales_declarantes", "2026-05-08")!.valor).toBe(209000);   // 4 × 52.374 = 209.496
    expect(baseMinima(tablas, "compras_generales_declarantes", "2026-07-01")!.valor).toBe(524000);     // vuelve la tabla general
  });
  it("concepto o fecha sin tabla vigente → null", () => {
    expect(baseMinima(tablas, "no_existe", "2026-03-10")).toBeNull();
    expect(baseMinima(tablas, "compras_generales_declarantes", "2025-03-10")).toBeNull();
  });
});

describe("decidir si se retiene", () => {
  const ret = (o: Partial<Condicion> = {}): Condicion => ({ estado: "retenible", impuestoId: "8982", fuente: "manual", ...o });
  const d = (condicion: Condicion | null, base: number, fecha = "2026-11-05") => decidirRetencion({ condicion, mapeo, tablas, base, fecha });

  it("retenible y base sobre el mínimo → aplica; bajo el mínimo → omite", () => {
    expect(d(ret(), 200_000)).toMatchObject({ accion: "aplicar", impuestoId: "8982", tarifa: 4 });
    expect(d(ret(), 100_000)).toMatchObject({ accion: "omitir" });
  });
  it("la base mínima depende de la fecha de la factura (suspensión de mayo-junio)", () => {
    expect(d(ret({ impuestoId: "8983" }), 600_000, "2026-11-05")).toMatchObject({ accion: "aplicar" });
    expect(d(ret({ impuestoId: "8983" }), 600_000, "2026-06-05")).toMatchObject({ accion: "omitir" }); // en junio la base era 1.414.000
  });
  it("NO retenible: no se retiene aunque la base alcance (autorretenedor, etc.)", () => {
    expect(d({ estado: "no_retenible", motivo: "autorretenedor", fuente: "manual" }, 50_000_000)).toMatchObject({ accion: "omitir" });
  });
  it("sin condición o desconocida: nunca decide sola", () => {
    expect(d(null, 5_000_000)).toMatchObject({ accion: "excepcion", motivo: "condicion_por_confirmar" });
    expect(d({ estado: "desconocido", fuente: "historial" }, 5_000_000)).toMatchObject({ accion: "excepcion" });
  });
  it("impuesto sin concepto → excepción con la opción; honorarios (base 0) retienen siempre", () => {
    expect(d(ret({ impuestoId: "9999" }), 5_000_000)).toMatchObject({ accion: "excepcion", motivo: "retefuente_sin_concepto" });
    expect(d(ret({ impuestoId: "8979" }), 10_000)).toMatchObject({ accion: "aplicar", tarifa: 11 });
  });
});

describe("aprender la condición del proveedor desde su historial", () => {
  const o = (base: number, retId: string | null, fecha = "2026-09-10") => ({ base, retId, fecha });
  it("retenido siempre que la base alcanzaba → retenible, con el concepto del impuesto", () => {
    const c = aprenderCondicion([o(300_000, "8982"), o(500_000, "8982"), o(90_000, null), o(1_000_000, "8982"), o(40_000, null)], { mapeo, tablas });
    expect(c).toMatchObject({ estado: "retenible", impuestoId: "8982", conceptoId: "servicios_generales_declarantes" });
    expect(c.evidencia).toMatchObject({ aplicadasSobreBase: 3, omitidasSobreBase: 0 });
  });
  it("compras sobre la base sin retención → desconocido (hay que confirmar)", () => {
    const c = aprenderCondicion([o(300_000, "8982"), o(500_000, "8982"), o(1_000_000, "8982"), o(800_000, null)], { mapeo, tablas });
    expect(c.estado).toBe("desconocido");
    expect(c.evidencia!.omitidasSobreBase).toBe(1);
  });
  it("nunca retenido en ≥3 compras sobre la base general → no retenible (a confirmar)", () => {
    const c = aprenderCondicion([o(2_000_000, null), o(3_000_000, null), o(900_000, null), o(100_000, null)], { mapeo, tablas });
    expect(c).toMatchObject({ estado: "no_retenible", motivo: "historial" });
  });
  it("pocas compras o impuesto sin concepto → desconocido", () => {
    expect(aprenderCondicion([o(2_000_000, null), o(100, null)], { mapeo, tablas }).estado).toBe("desconocido");
    expect(aprenderCondicion([o(300_000, "9999"), o(500_000, "9999"), o(700_000, "9999")], { mapeo, tablas }).estado).toBe("desconocido");
  });
});

import { sugerirConcepto } from "../src/lib/retencion/cargar";
import { leerTablaBases } from "../src/lib/retencion/importar";
import { proponerCompra } from "../src/lib/compras/proponer";
import { agregarReglas } from "../src/lib/learning/aggregate";
import { lineasDeFactura } from "../src/lib/learning/extract";
import { indexarReglas } from "../src/lib/learning/backtest";

describe("sugerir el concepto de un impuesto de retefuente de Siigo", () => {
  it("por nombre y tarifa; lo ambiguo queda sin concepto para que lo elija una persona", () => {
    expect(sugerirConcepto("Servicios 4%", 4)).toBe("servicios_generales_declarantes");
    expect(sugerirConcepto("Compras 2.5%", 2.5)).toBe("compras_generales_declarantes");
    expect(sugerirConcepto("Compras 3.5%", 3.5)).toBe("compras_generales_no_declarantes");
    expect(sugerirConcepto("Honorarios 11%", 11)).toBe("honorarios_personas_juridicas");
    expect(sugerirConcepto("Servicios 2%", 2)).toBeNull();
    expect(sugerirConcepto("Servicios 3.5%", 3.5)).toBeNull();
  });
});

describe("importar una tabla de bases desde Excel", () => {
  it("lee concepto, base_uvt y tarifas; ignora filas incompletas", () => {
    const r = leerTablaBases({ nombre: "T", filas: [["Tabla"], ["Concepto", "Base UVT", "Tarifa declarante", "Tarifa no declarante"], ["Compras generales", 10, 2.5, 3.5], ["Servicios generales", "2", "4", "6"], ["", 5, 1, 1], ["Sin base", null, 1, 1]] });
    expect(r.conceptos).toHaveLength(2);
    expect(r.conceptos[0]).toMatchObject({ id: "compras_generales", base_uvt: 10, tarifa_declarante: 2.5, tarifa_no_declarante: 3.5 });
    expect(r.conceptos[1]).toMatchObject({ base_uvt: 2, tarifa_declarante: 4 });
    expect(r.ignoradas).toEqual([5, 6]);
  });
  it("falla con claridad si no es una tabla de bases", () => {
    expect(() => leerTablaBases({ nombre: "X", filas: [["a", "b"]] })).toThrow(/concepto/);
  });
});

describe("la propuesta respeta la condición del proveedor", () => {
  const hist = Array.from({ length: 20 }, (_, i) => ({ date: `2026-0${(i % 9) + 1}-10`, supplier: { identification: "800" }, items: [{ type: "Account", code: "51959501", description: "Servicio", total: 1, taxes: [{ id: 8977, type: "IVA", percentage: 19, value: 1 }] }] }));
  const indice = indexarReglas(agregarReglas(hist.flatMap((d) => lineasDeFactura("compra", d)), new Date("2026-11-27")));
  const fac = (base: number, fecha = "2026-11-05") => ({ cufe: "c".repeat(96), tipoDoc: "F", esNotaCredito: false, prefijo: "FE", numero: "1", numeroCompleto: "FE1", fecha, fechaVencimiento: fecha, moneda: "COP", formaPago: "", medioPago: "", nota: "", emisorNit: "800", emisorNombre: "P", emisorNombreComercial: "", emisorRegimen: "", emisorTipoContribuyente: "", compradorNit: "900", compradorNombre: "E", subtotal: base, baseGravable: base, iva: base * 0.19, tarifaIva: 19, inc: 0, reteIva: 0, reteRenta: 0, reteIca: 0, totalImpuestos: base * 0.19, total: base * 1.19, anticipos: 0, descuentoGlobal: 0, recargoGlobal: 0,
    lineas: [{ nro: 1, codigo: "", descripcion: "Servicio", unidad: "", cantidad: 1, precioUnitario: base, subtotal: base, porcDescuento: 0, descuento: 0, recargo: 0, baseIva: base, iva: base * 0.19, porcIva: 19, baseInc: 0, inc: 0, porcInc: null }] });
  const cfg = { tipoComprobanteFc: 1, medioPagoId: 2, umbralConfianza: 0.9, minEvidencia: 5, politicaImpuestos: { iva_compras: { "19": 8977 } } };
  const run = (base: number, condicion: Condicion | null, resp?: string[], fecha?: string) => proponerCompra({ factura: fac(base, fecha), indice, config: cfg, puc: new Map([["51959501", { transaccional: true }]]), tercerosSiigo: new Set(["800"]), duplicados: new Set(),
    condiciones: condicion ? new Map([["800", condicion]]) : new Map(), tablasBases: tablas, mapeoRetencion: mapeo, responsabilidades: new Map([["800", resp ?? []]]) });

  it("retenible con base sobre el mínimo → aplica; bajo → no", () => {
    const c: Condicion = { estado: "retenible", impuestoId: "8982", fuente: "manual" };
    expect(run(300_000, c).payload!.items[0].taxes).toEqual([{ id: 8977 }, { id: 8982 }]);
    expect(run(50_000, c).payload!.items[0].taxes).toEqual([{ id: 8977 }]);
  });
  it("no retenible (p. ej. autorretenedor) → nunca se retiene, aunque tenga historial de retención", () => {
    const p = run(5_000_000, { estado: "no_retenible", motivo: "autorretenedor", fuente: "manual" });
    expect(p.estado).toBe("listo");
    expect(p.payload!.items[0].taxes).toEqual([{ id: 8977 }]);
  });
  it("proveedor con retención en el historial pero sin condición confirmada → excepción, con la pista de Siigo", () => {
    const h = hist.map((d) => ({ ...d, items: [{ ...d.items[0], taxes: [...d.items[0].taxes, { id: 8982, type: "Retefuente", percentage: 4, value: 1 }] }] }));
    const ix = indexarReglas(agregarReglas(h.flatMap((d) => lineasDeFactura("compra", d)), new Date("2026-11-27")));
    const p = proponerCompra({ factura: fac(300_000), indice: ix, config: cfg, puc: new Map([["51959501", { transaccional: true }]]), tercerosSiigo: new Set(["800"]), duplicados: new Set(), condiciones: new Map(), tablasBases: tablas, mapeoRetencion: mapeo, responsabilidades: new Map([["800", ["O-47"]]]) });
    const e = p.excepciones.find((x) => x.motivo === "condicion_por_confirmar")!;
    expect(e).toBeTruthy();
    expect(e.mensaje).toMatch(/No sujeto|Régimen simple|suele no retenerse/i);
  });
  it("la base mínima cambia según la fecha de la factura (mayo-junio de 2026)", () => {
    const c: Condicion = { estado: "retenible", impuestoId: "8983", fuente: "manual" };
    expect(run(600_000, c, [], "2026-11-05").payload!.items[0].taxes).toEqual([{ id: 8977 }, { id: 8983 }]);
    expect(run(600_000, c, [], "2026-06-05").payload!.items[0].taxes).toEqual([{ id: 8977 }]); // base de 27 UVT
  });
});

import { candidatosPorTarifa } from "../src/lib/retencion/cargar";
describe("candidatos de concepto según el porcentaje del impuesto de Siigo", () => {
  const ids = (t: number) => candidatosPorTarifa(tablas, t).map((c) => c.id);
  it("1 %: transporte de carga, pasajeros aéreo/marítimo y servicios temporales (todos 2 UVT)", () => {
    expect(ids(1)).toEqual(expect.arrayContaining(["transporte_carga", "transporte_pasajeros_aereo_maritimo", "servicios_temporales_aiu"]));
  });
  it("2 %: vigilancia y aseo (2 UVT), salud IPS (2 UVT) y construcción (10 UVT)", () => {
    const c = candidatosPorTarifa(tablas, 2);
    expect(c.map((x) => x.id)).toEqual(expect.arrayContaining(["vigilancia_aseo_aiu", "salud_ips", "construccion_urbanizacion"]));
    expect(c.find((x) => x.id === "construccion_urbanizacion")!.base_uvt).toBe(10);
  });
  it("3,5 %: hoteles/restaurantes (2 UVT), pasajeros terrestre (10 UVT), software (0 UVT)…", () => {
    expect(ids(3.5)).toEqual(expect.arrayContaining(["hoteles_restaurantes_declarantes", "transporte_pasajeros_terrestre_declarantes", "licenciamiento_software"]));
  });
  it("sin tarifa o sin tablas → vacío; usa la tabla general, no la excepción de mayo-junio", () => {
    expect(candidatosPorTarifa(tablas, null)).toEqual([]);
    expect(candidatosPorTarifa([], 4)).toEqual([]);
    expect(candidatosPorTarifa(tablas, 4).map((c) => c.concepto).join()).not.toMatch(/suspensión/i);
  });
});

describe("aprenderCondicion: historial sin tabla vigente y tolerancia", () => {
  const mapeo = new Map([["8983", { conceptoId: "compras_generales_declarantes", tarifa: 2.5 }]]);
  const t2026 = { year: 2026, valid_from: "2026-01-01", valid_to: "2026-12-31", uvt: 52374, concepts: [{ id: "compras_generales_declarantes", concepto: "Compras", base_uvt: 10, tarifa_declarante: 2.5, tarifa_no_declarante: 3.5 }] } as any;
  const ret = (fecha: string, base = 5_000_000) => ({ fecha, base, retId: "8983" });
  const sin = (fecha: string, base: number) => ({ fecha, base, retId: null });

  it("antes: compras bajo la base de 2025 sin retención contaban como omitidas; ahora se juzgan con la base de su año", () => {
    const obs = [ret("2026-03-01"), ret("2026-04-01"), ret("2026-05-01"), sin("2025-06-06", 264_800), sin("2025-07-01", 1_000_000)];
    const sinHistoricas = aprenderCondicion(obs, { mapeo, tablas: [t2026] });
    expect(sinHistoricas.evidencia?.omitidasSobreBase ?? 0).toBe(0);          // sin base conocida en 2025: ni omisión ni retención debida
    expect(sinHistoricas.evidencia?.sinBaseConocida).toBe(2);
    const t2025 = { ...t2026, year: 2025, valid_from: "2025-01-01", valid_to: "2025-12-31", uvt: 49799, concepts: [{ ...t2026.concepts[0], base_uvt: 27 }] };
    const conHistoricas = aprenderCondicion(obs, { mapeo, tablas: [t2026, t2025] });
    expect(conHistoricas.evidencia?.omitidasSobreBase).toBe(0);               // 264.800 y 1.000.000 < 1.345.000
    expect(conHistoricas.estado).toBe("retenible");
  });

  it("una omisión antigua aislada se tolera si las últimas compras sobre la base se retuvieron", () => {
    const t2025 = { ...t2026, year: 2025, valid_from: "2025-01-01", valid_to: "2025-12-31", uvt: 49799, concepts: [{ ...t2026.concepts[0], base_uvt: 27 }] };
    const obs = [sin("2025-08-06", 10_315_200), ...Array.from({ length: 30 }, (_, i) => ret(`2025-09-${String((i % 28) + 1).padStart(2, "0")}`))];
    const c = aprenderCondicion(obs, { mapeo, tablas: [t2026, t2025] });
    expect(c.estado).toBe("retenible");
    expect(c.evidencia?.omitidasSobreBase).toBe(1);
  });

  it("una omisión reciente sí impide marcarlo retenible", () => {
    const obs = [ret("2026-01-10"), ret("2026-02-10"), ret("2026-03-10"), sin("2026-09-10", 5_000_000)];
    expect(aprenderCondicion(obs, { mapeo, tablas: [t2026] }).estado).toBe("desconocido");
  });
});

describe("proveedor con varios conceptos (compras y servicios)", () => {
  const mapeo = new Map([["8983", { conceptoId: "compras_generales_declarantes", tarifa: 2.5 }], ["8982", { conceptoId: "servicios_generales_declarantes", tarifa: 4 }]]);
  const t = { year: 2026, valid_from: "2026-01-01", valid_to: "2026-12-31", uvt: 52374, concepts: [
    { id: "compras_generales_declarantes", concepto: "Compras", base_uvt: 10, tarifa_declarante: 2.5, tarifa_no_declarante: 3.5 },
    { id: "servicios_generales_declarantes", concepto: "Servicios", base_uvt: 2, tarifa_declarante: 4, tarifa_no_declarante: 6 }] } as any;
  const r = (fecha: string, base: number, retId: string | null) => ({ fecha, base, retId });
  const obs = [r("2026-08-01", 800_000, "8983"), r("2026-08-02", 900_000, "8983"), r("2026-08-03", 700_000, "8983"), r("2026-08-04", 150_000, "8982"), r("2026-08-05", 200_000, "8982"),
    r("2026-08-06", 300_000, null) /* entre 105.000 y 524.000 sin retención: podía ser compra → ambigua, no omisión */];

  it("aprende las dos alternativas y no cuenta como omisión la compra ambigua", () => {
    const c = aprenderCondicion(obs, { mapeo, tablas: [t] });
    expect(c.estado).toBe("retenible");
    expect(c.evidencia?.alternativas?.map((a) => a.impuestoId)).toEqual(["8983", "8982"]);
    expect(c.evidencia?.omitidasSobreBase).toBe(0);
    expect(c.evidencia?.ambiguas).toBe(1);
  });

  it("una compra sin retención sobre la base más alta sí es omisión cierta", () => {
    const c = aprenderCondicion([...obs, r("2026-08-07", 2_000_000, null)], { mapeo, tablas: [t] });
    expect(c.evidencia?.omitidasSobreBase).toBe(1);
  });

  it("al decidir: bajo la base menor se omite; por encima se pide el concepto de la factura con ambas opciones", () => {
    const cond = aprenderCondicion(obs, { mapeo, tablas: [t] });
    const bajo = decidirRetencion({ condicion: cond, mapeo, tablas: [t], base: 50_000, fecha: "2026-09-01" });
    expect(bajo.accion).toBe("omitir");
    const alto = decidirRetencion({ condicion: cond, mapeo, tablas: [t], base: 300_000, fecha: "2026-09-01" });
    expect(alto.accion).toBe("excepcion");
    if (alto.accion === "excepcion") { expect(alto.motivo).toBe("retefuente_concepto_ambiguo"); expect(alto.opciones?.map((o) => o.impuestoId)).toEqual(["8983", "8982"]); }
  });
});

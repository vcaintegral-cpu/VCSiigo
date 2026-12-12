// Bases mínimas de 2024 y 2025 para las dos retenciones más frecuentes (compras y servicios generales).
// Antes del Decreto 572 de 2025 regían 27 UVT para compras y 4 UVT para servicios. UVT 2024 = $47.065 (Resolución DIAN 187 de 2023)
// y UVT 2025 = $49.799 (Resolución DIAN 193 de 2024). Solo se usan para APRENDER del historial (qué compras alcanzaban la base en su
// fecha); los demás conceptos de esos años no se registran: si falta la tabla, el aprendizaje los ignora en vez de suponer una base.
// Verifique contra su tabla de cada año y edítelas en «Cargar tabla» si difieren.
import type { ConceptoBase, TablaBases } from "./tipos";

const b = (id: string, concepto: string, base_uvt: number): ConceptoBase => ({ id, concepto, base_uvt, tarifa_declarante: null, tarifa_no_declarante: null });
const CONCEPTOS_ANTERIORES: ConceptoBase[] = [
  b("compras_generales_declarantes", "Compras generales (declarantes) — régimen anterior al Decreto 572", 27),
  b("compras_generales_no_declarantes", "Compras generales (no declarantes) — régimen anterior al Decreto 572", 27),
  b("servicios_generales_declarantes", "Servicios generales (declarantes) — régimen anterior al Decreto 572", 4),
  b("servicios_generales_no_declarantes", "Servicios generales (no declarantes) — régimen anterior al Decreto 572", 4),
];
const SOURCE = "Régimen anterior al Decreto 572/2025 (27 UVT compras, 4 UVT servicios); UVT oficial del año. Solo para aprender del historial.";

export const TABLA_2024: TablaBases = { year: 2024, valid_from: "2024-01-01", valid_to: "2024-12-31", uvt: 47065, concepts: CONCEPTOS_ANTERIORES, source: SOURCE };
export const TABLA_2025: TablaBases = { year: 2025, valid_from: "2025-01-01", valid_to: "2025-12-31", uvt: 49799, concepts: CONCEPTOS_ANTERIORES, source: SOURCE };
export const TABLAS_HISTORICAS = [TABLA_2024, TABLA_2025];

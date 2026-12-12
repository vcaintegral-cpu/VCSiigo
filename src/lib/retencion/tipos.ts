/** Modelo de la retención en la fuente (tablas de bases mínimas y condición del proveedor). Tomado del diseño de la herramienta anterior de la firma. */

export type ConceptoBase = {
  id: string;
  concepto: string;
  base_uvt: number;
  tarifa_declarante?: number | null;
  tarifa_no_declarante?: number | null;
  notas?: string | null;
};

/** Tabla de bases con vigencia. Para cada concepto manda la tabla vigente en la fecha de la factura que empezó más tarde y lo contiene. */
export type TablaBases = {
  id?: string;
  year: number;
  valid_from: string;       // AAAA-MM-DD
  valid_to: string | null;  // null = sin fin
  uvt: number;
  concepts: ConceptoBase[];
  source?: string | null;
};

export type EstadoCondicion = "retenible" | "no_retenible" | "desconocido";
export type MotivoSinRetencion = "autorretenedor" | "regimen_especial" | "no_sujeto" | "gran_contribuyente" | "no_declarante" | "otro" | "historial";
export const MOTIVO_LABEL: Record<MotivoSinRetencion, string> = {
  autorretenedor: "Autorretenedor",
  regimen_especial: "Régimen tributario especial (ESAL)",
  no_sujeto: "No sujeto / no contribuyente",
  gran_contribuyente: "Gran contribuyente",
  no_declarante: "No declarante / tarifa especial",
  otro: "Otra condición",
  historial: "Sin retención en su historial",
};

export type Condicion = {
  estado: EstadoCondicion;
  motivo?: MotivoSinRetencion | null;
  conceptoId?: string | null;
  impuestoId?: string | null;
  tarifa?: number | null;
  fuente: "manual" | "historial";
  evidencia?: { aplicadasSobreBase?: number; omitidasSobreBase?: number; retenidasBajoBase?: number; sinBaseConocida?: number; documentos?: number; nota?: string };
};

/** Impuesto de retefuente de Siigo → concepto de la tabla de bases. */
export type MapeoRetencion = Map<string, { conceptoId: string | null; tarifa: number | null }>;

/** Responsabilidades fiscales de Siigo/RUT que suelen indicar que NO se retiene (solo como SUGERENCIA, nunca decide sola). */
export const SUGERENCIA_POR_RESPONSABILIDAD: Record<string, MotivoSinRetencion> = {
  "O-15": "autorretenedor",
  "O-13": "gran_contribuyente",
  "O-47": "no_sujeto", // régimen simple de tributación
};

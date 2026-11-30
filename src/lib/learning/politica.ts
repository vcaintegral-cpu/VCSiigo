/** Política de impuestos por empresa (configuración, no predicción). */
export type PoliticaImpuestos = {
  /** Tarifa de IVA (%) → id del impuesto de Siigo para COMPRAS. Ej.: { "19": 8977, "5": 8978 } (unifica el IVA descontable). */
  iva_compras?: Record<string, number>;
};

/** Id de IVA que fija la política para una tarifa, o null si no hay política para esa tarifa. */
export function ivaPorPolitica(politica: PoliticaImpuestos | null | undefined, tarifa: number | null | undefined): string | null {
  if (tarifa == null) return null;
  const id = politica?.iva_compras?.[String(tarifa)];
  return id == null ? null : String(id);
}

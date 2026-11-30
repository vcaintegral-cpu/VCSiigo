/**
 * Confianza de una regla = proporción de uso × factor de muestra × factor de vigencia.
 *  - proporción: evidencia / total del grupo (tercero + tipo + rol [+ concepto]).
 *  - muestra: n / (n + K); con K=2, una sola observación no pasa de 0.33.
 *  - vigencia: -15 % si la última vez fue hace más de 18 meses.
 * Techo 0.99 (nunca "certeza absoluta").
 */
export const K_MUESTRA = 2;

/** Vida media del peso de una observación: a los 120 días pesa la mitad. Así un cambio reciente de criterio le gana a dos años de historia. */
export const VIDA_MEDIA_DIAS = 120;
/** Cuántas observaciones recientes deben coincidir para que una regla se considere ESTABLE. */
export const K_ESTABILIDAD = 4;

/** Peso de una observación según su antigüedad (sin fecha se trata como de hace un año). */
export function pesoReciente(fecha: string | null, hoy: Date): number {
  const dias = fecha ? Math.max(0, (hoy.getTime() - new Date(fecha).getTime()) / 86_400_000) : 365;
  return Math.pow(0.5, dias / VIDA_MEDIA_DIAS);
}

/** Tope de confianza según la estabilidad: si las últimas observaciones no coinciden entre sí, la regla no puede ser "segura". */
export function topeEstabilidad(coincidenciasRecientes: number, observacionesRecientes: number): number {
  if (observacionesRecientes < 2) return 1;
  return 0.5 + 0.5 * (coincidenciasRecientes / observacionesRecientes);
}

/**
 * `proporcion` (opcional): reemplaza evidencia/total por una proporción ponderada por vigencia (ver pesoReciente).
 */
export function calcularConfianza(evidencia: number, total: number, ultimaVez: string | null, hoy = new Date(), proporcion?: number): number {
  if (total <= 0 || evidencia <= 0) return 0;
  const prop = proporcion ?? evidencia / total;
  const muestra = evidencia / (evidencia + K_MUESTRA);
  let vigencia = 1;
  if (ultimaVez) {
    const meses = (hoy.getTime() - new Date(ultimaVez).getTime()) / (1000 * 60 * 60 * 24 * 30.44);
    if (meses > 18) vigencia = 0.85;
  }
  return Math.min(0.99, Math.round(prop * muestra * vigencia * 10000) / 10000);
}

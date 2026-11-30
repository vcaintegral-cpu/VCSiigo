/**
 * Aprende, por proveedor, CUÁNDO se aplica la retefuente: casi siempre depende de que la base del documento alcance un mínimo
 * (compras/servicios en UVT). En vez de adivinar la tabla de bases, se deduce del historial del proveedor:
 *   umbral = la menor base con la que se aplicó; "sin retención" = las bases por debajo (hasta la mayor que NO se aplicó).
 * Si el historial se contradice (se aplicó con bases altas y no con otras igual de altas, o con varios impuestos distintos),
 * la regla se marca inconsistente y NO se aplica sola.
 */
type Obj = Record<string, any>;

export type ObsRetefuente = { base: number; retId: string | null; tarifa: number | null };
export type UmbralRetefuente = {
  impuestoId: string; tarifa: number | null; umbral: number; maxNoAplicada: number | null;
  aplicadas: number; noAplicadas: number; violaciones: number; consistente: boolean; motivo: string | null;
};

/** Base del documento y retefuente aplicada (por ítem) en una compra de Siigo. */
export function observacionRetefuente(doc: Obj): ObsRetefuente | null {
  const items: Obj[] = doc.items ?? [];
  const base = items.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 1) - (Number(it.discount) || 0), 0);
  if (!(base > 0)) return null;
  const ids = new Map<string, { n: number; tarifa: number | null }>();
  for (const it of items) for (const t of (it.taxes as Obj[]) ?? []) {
    if (!/retefuente/i.test(String(t.type ?? ""))) continue;
    const k = String(t.id);
    const e = ids.get(k) ?? ids.set(k, { n: 0, tarifa: t.percentage == null ? null : Number(t.percentage) }).get(k)!;
    e.n++;
  }
  if (ids.size === 0) return { base: Math.round(base * 100) / 100, retId: null, tarifa: null };
  if (ids.size > 1) return { base: Math.round(base * 100) / 100, retId: "mixto", tarifa: null };
  const [[id, e]] = [...ids.entries()] as [string, { n: number; tarifa: number | null }][];
  return { base: Math.round(base * 100) / 100, retId: id, tarifa: e.tarifa };
}

export function aprenderUmbral(obs: ObsRetefuente[]): UmbralRetefuente | null {
  const aplicadas = obs.filter((o) => o.retId);
  const no = obs.filter((o) => !o.retId);
  if (aplicadas.length < 3 || obs.length < 5) return null; // poca evidencia: no hay regla (se usa el precedente simple)

  const conteo = new Map<string, number>();
  for (const o of aplicadas) conteo.set(o.retId!, (conteo.get(o.retId!) ?? 0) + 1);
  const [idTop, nTop] = [...conteo.entries()].sort((a, b) => b[1] - a[1])[0]!;
  const tarifas = aplicadas.filter((o) => o.retId === idTop && o.tarifa != null).map((o) => o.tarifa!);
  const tarifa = tarifas.length ? tarifas.sort((a, b) => tarifas.filter((x) => x === b).length - tarifas.filter((x) => x === a).length)[0]! : null;

  const delTop = aplicadas.filter((o) => o.retId === idTop);
  const umbral = no.length === 0 ? 0 : Math.min(...delTop.map((o) => o.base));
  const maxNo = no.length ? Math.max(...no.map((o) => o.base)) : null;
  const otrosIds = aplicadas.length - nTop;
  const violaciones = no.filter((o) => o.base >= umbral).length + otrosIds;
  const varios = idTop === "mixto" || otrosIds / aplicadas.length > 0.15;
  const consistente = !varios && violaciones / obs.length <= 0.03;
  return {
    impuestoId: idTop, tarifa, umbral, maxNoAplicada: maxNo, aplicadas: aplicadas.length, noAplicadas: no.length, violaciones, consistente,
    motivo: consistente ? null : varios ? "varios_impuestos" : `${violaciones} contradicciones`,
  };
}

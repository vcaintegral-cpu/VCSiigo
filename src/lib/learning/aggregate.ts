import { calcularConfianza, K_ESTABILIDAD, pesoReciente, topeEstabilidad } from "./confidence";
import type { LineaContable, ReglaCalculada } from "./types";

/** Separador de la clave de grupo: el concepto de contexto de impuesto contiene "|" (ctx4:5195|19). */
const SEP = "\u001f";
const ROLES_CON_CONCEPTO = new Set(["gasto_costo", "ingreso", "activo"]);
/** Roles cuya regla vale por su impuesto/tarifa aunque la línea no traiga cuenta contable. */
const ROLES_DE_IMPUESTO = new Set(["iva", "retefuente", "reteica", "reteiva", "autorretencion", "impoconsumo"]);
/** Una regla por concepto necesita al menos esta evidencia; con 1 sola observación es ruido y llena la tabla. */
const MIN_EVIDENCIA_CONCEPTO = 2;

/** Clave de concepto para reglas de impuesto por contexto: ctx4:5195|19 (prefijo de cuenta + tarifa). */
export const claveContextoImpuesto = (prefijo: number, cuenta: string, tarifa: number) => `ctx${prefijo}:${cuenta.slice(0, prefijo)}|${tarifa}`;

/** Contexto por producto: prod:MOB012|19. El impuesto lo define la ficha del producto, es global de la empresa. */
export const claveContextoProducto = (codigo: string, tarifa: number) => `prod:${codigo}|${tarifa}`;

function moda<T>(valores: T[]): T | null {
  if (!valores.length) return null;
  const m = new Map<T, number>();
  for (const v of valores) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * Agrupa líneas por (tercero, tipo, rol, concepto) y por cada cuenta/naturaleza observada
 * genera una regla con su nivel de confianza.
 * Genera siempre la regla general (concepto = '') y, para gasto/ingreso/activo,
 * también reglas por concepto cuando la descripción existe.
 */
export function agregarReglas(lineas: LineaContable[], hoy = new Date()): ReglaCalculada[] {
  type Acum = { n: number; w: number; tarifas: number[]; ccs: string[]; min: string | null; max: string | null };
  const grupos = new Map<string, { total: number; peso: number; obs: { t: number; pk: string }[]; patrones: Map<string, Acum>; meta: LineaContable }>();

  const agregar = (l: LineaContable, concepto: string) => {
    const gk = [l.terceroNit, l.tipoDocumento, l.rol, concepto].join(SEP);
    let g = grupos.get(gk);
    if (!g) {
      g = { total: 0, peso: 0, obs: [], patrones: new Map(), meta: l };
      grupos.set(gk, g);
    }
    g.total++;
    const w = pesoReciente(l.fecha, hoy);
    g.peso += w;
    const pk = `${l.cuenta}|${l.naturaleza}|${l.impuestoId ?? ""}`;
    g.obs.push({ t: l.fecha ? new Date(l.fecha).getTime() : -Infinity, pk });
    let a = g.patrones.get(pk);
    if (!a) {
      a = { n: 0, w: 0, tarifas: [], ccs: [], min: null, max: null };
      g.patrones.set(pk, a);
    }
    a.n++;
    a.w += w;
    if (l.tarifa != null) a.tarifas.push(l.tarifa);
    if (l.centroCosto) a.ccs.push(l.centroCosto);
    if (l.fecha) {
      if (!a.min || l.fecha < a.min) a.min = l.fecha;
      if (!a.max || l.fecha > a.max) a.max = l.fecha;
    }
  };

  for (const l of lineas) {
    if (!l.terceroNit) continue;
    // Sin cuenta contable (líneas tipo Product de ventas/compras) no hay precedente de cuenta que aprender.
    // Solo se conservan las líneas de impuesto, que valen por su `impuesto_id` y tarifa.
    if (!l.cuenta && !(ROLES_DE_IMPUESTO.has(l.rol) && (l.impuestoId || l.tarifa != null))) continue;
    agregar(l, "");
    // Contexto del impuesto: el id correcto depende de la cuenta de la línea (p. ej. "IVA Gastos 19%" vs "IVA compras 19%")
    // y de la tarifa. Se aprende por tercero y también global de la empresa (tercero "*").
    if (ROLES_DE_IMPUESTO.has(l.rol) && l.cuentaBase && l.tarifa != null) {
      for (const pref of [4, 2]) {
        const ctx = claveContextoImpuesto(pref, l.cuentaBase, l.tarifa);
        agregar(l, ctx);
        agregar({ ...l, terceroNit: "*" }, ctx);
      }
    }
    if (ROLES_DE_IMPUESTO.has(l.rol) && l.productoCodigo && l.tarifa != null) {
      agregar({ ...l, terceroNit: "*" }, claveContextoProducto(l.productoCodigo, l.tarifa));
    }
    if (l.concepto && ROLES_CON_CONCEPTO.has(l.rol)) agregar(l, l.concepto);
  }

  const reglas: ReglaCalculada[] = [];
  for (const [gk, g] of grupos) {
    const concepto = gk.split(SEP)[3] ?? "";
    const recientes = [...g.obs].sort((x, y) => y.t - x.t).slice(0, K_ESTABILIDAD);
    for (const [pk, a] of g.patrones) {
      const [cuenta, naturaleza, impuestoId] = pk.split("|");
      reglas.push({
        terceroNit: g.meta.terceroNit,
        tipoDocumento: g.meta.tipoDocumento,
        rolLinea: g.meta.rol,
        concepto,
        cuentaPuc: cuenta,
        naturaleza: naturaleza as "D" | "C",
        tarifa: moda(a.tarifas),
        impuestoId: impuestoId ?? "",
        centroCosto: moda(a.ccs),
        evidenciaN: a.n,
        totalN: g.total,
        // proporción ponderada por vigencia y tope por estabilidad de las últimas observaciones
        confianza: Math.min(
          calcularConfianza(a.n, g.total, a.max, hoy, g.peso > 0 ? a.w / g.peso : undefined),
          topeEstabilidad(recientes.filter((o) => o.pk === pk).length, recientes.length),
        ),
        primeraVez: a.min,
        ultimaVez: a.max,
      });
    }
  }
  return reglas.filter((r) => r.concepto === "" || r.evidenciaN >= MIN_EVIDENCIA_CONCEPTO);
}

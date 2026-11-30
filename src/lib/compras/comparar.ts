/**
 * Compara lo que el motor HABRÍA propuesto con una compra que la persona ya registró en Siigo.
 * Es la medición del modo sombra con datos reales del mes: no depende del historial usado para entrenar.
 */
import { round2 } from "../util/parse";
import type { LineaPropuesta } from "./proponer";

export type Comparacion = {
  resultado: "coincide" | "difiere" | "no_comparable";
  /** El motor habría pasado todas las compuertas (sin excepciones) y coincide: lo que podría ir sin revisión. */
  autoCorrecto: boolean;
  /** El motor habría pasado todas las compuertas: esta compra habría ido sin revisión (acierte o no). */
  pasariaSola: boolean;
  diferencias: string[];
  siigoPorCuenta?: Record<string, number>;
  propuestaPorCuenta?: Record<string, number>;
};

type ItemSiigo = { type?: string; code?: string; price?: number; quantity?: number; discount?: number; taxes?: { id?: number; type?: string }[] };

const porCuentaSiigo = (items: ItemSiigo[]) => {
  const m = new Map<string, number>();
  for (const it of items) if (it.type === "Account" && it.code) m.set(String(it.code), round2((m.get(String(it.code)) ?? 0) + (it.price ?? 0) * (it.quantity ?? 1) - (it.discount ?? 0)));
  return m;
};

export function compararConSiigo(lineas: LineaPropuesta[], retefuenteId: string | null, hubieraSidoExcepcion: boolean, siigoItems: ItemSiigo[] | null | undefined): Comparacion {
  if (!siigoItems?.length) return { resultado: "no_comparable", autoCorrecto: false, pasariaSola: !hubieraSidoExcepcion, diferencias: ["El documento en Siigo no trae líneas en el espejo"] };
  if (siigoItems.some((i) => i.type !== "Account")) return { resultado: "no_comparable", autoCorrecto: false, pasariaSola: !hubieraSidoExcepcion, diferencias: ["La compra en Siigo usa productos (inventario), no cuentas"] };

  const real = porCuentaSiigo(siigoItems);
  const propuesta = new Map<string, number>();
  for (const l of lineas) {
    const c = l.cuenta ?? l.cuentaSugerida;
    if (c) propuesta.set(c, round2((propuesta.get(c) ?? 0) + l.base));
  }
  const dif: string[] = [];
  for (const [c, v] of real) if (Math.abs((propuesta.get(c) ?? 0) - v) > 1) dif.push(`Cuenta ${c}: Siigo ${v}, propuesta ${propuesta.get(c) ?? 0}`);
  for (const [c, v] of propuesta) if (!real.has(c)) dif.push(`Cuenta ${c}: propuesta ${v}, Siigo no la usó`);

  const retSiigo = new Set(siigoItems.flatMap((i) => (i.taxes ?? []).filter((t) => /retefuente/i.test(t.type ?? "")).map((t) => String(t.id))));
  if (retefuenteId && !retSiigo.has(retefuenteId)) dif.push(`Retefuente ${retefuenteId} propuesta y Siigo no la aplicó`);
  if (!retefuenteId && retSiigo.size) dif.push(`Siigo aplicó retefuente (${[...retSiigo].join(",")}) y la propuesta no`);

  const coincide = dif.length === 0;
  return {
    resultado: coincide ? "coincide" : "difiere", autoCorrecto: coincide && !hubieraSidoExcepcion, pasariaSola: !hubieraSidoExcepcion, diferencias: dif,
    siigoPorCuenta: Object.fromEntries(real), propuestaPorCuenta: Object.fromEntries(propuesta),
  };
}

/**
 * ¿Esta factura del RECIBIDOS ya está registrada en Siigo?
 *  1) Por NÚMERO: mismo proveedor y mismo prefijo+número de la factura del proveedor (FE-1234 = FE1234).
 *  2) Por DÍGITOS del número: la persona digitó solo "1234" (sin el prefijo FE) y la fecha es cercana (≤ 60 días).
 *  3) Por VALOR: si la persona no digitó el número de la factura del proveedor, mismo proveedor, mismo total (±1 peso)
 *     y fecha cercana (≤ 45 días); cada compra de Siigo solo se asigna a una factura.
 */
import { daysBetween } from "../util/parse";
import { claveDuplicado } from "./proponer";

export type CompraSiigo = { siigoId: string; nit: string; fecha: string | null; total: number | null; prefijo: string; numero: string; items: any[] };
export type IndiceSiigo = { porNumero: Map<string, CompraSiigo>; porNit: Map<string, CompraSiigo[]>; porDigitos: Map<string, CompraSiigo[]> };
export type Hallazgo = { compra: CompraSiigo; por: "numero" | "digitos" | "valor" };
const digitosDe = (n: string) => n.replace(/\D/g, "").replace(/^0+/, "");

export function indexarComprasSiigo(compras: CompraSiigo[]): IndiceSiigo {
  const porNumero = new Map<string, CompraSiigo>(), porNit = new Map<string, CompraSiigo[]>(), porDigitos = new Map<string, CompraSiigo[]>();
  for (const c of compras) {
    if (c.numero) {
      porNumero.set(claveDuplicado(c.nit, c.prefijo, c.numero), c);
      const k = `${c.nit}|${digitosDe(c.numero)}`;
      if (digitosDe(c.numero).length >= 4) (porDigitos.get(k) ?? porDigitos.set(k, []).get(k)!).push(c);
    }
    (porNit.get(c.nit) ?? porNit.set(c.nit, []).get(c.nit)!).push(c);
  }
  return { porNumero, porNit, porDigitos };
}

export function buscarCompraEnSiigo(f: { emisorNit: string; prefijo: string; numero: string; fecha: string; total: number }, ix: IndiceSiigo, usadas: Set<string>): Hallazgo | null {
  const porNum = ix.porNumero.get(claveDuplicado(f.emisorNit, f.prefijo, f.numero));
  if (porNum) { usadas.add(porNum.siigoId); return { compra: porNum, por: "numero" }; }
  const dig = digitosDe(f.numero);
  const porDig = dig.length >= 4 ? (ix.porDigitos.get(`${f.emisorNit}|${dig}`) ?? []).filter((c) => !usadas.has(c.siigoId) && (!c.fecha || !f.fecha || daysBetween(c.fecha, f.fecha) <= 60)) : [];
  if (porDig[0]) { usadas.add(porDig[0].siigoId); return { compra: porDig[0], por: "digitos" }; }
  const candidatas = (ix.porNit.get(f.emisorNit) ?? [])
    .filter((c) => !usadas.has(c.siigoId) && !c.numero && c.total != null && Math.abs(c.total - f.total) <= 1 && (!c.fecha || !f.fecha || daysBetween(c.fecha, f.fecha) <= 45))
    .sort((a, b) => daysBetween(a.fecha ?? "", f.fecha) - daysBetween(b.fecha ?? "", f.fecha));
  const mejor = candidatas[0];
  if (!mejor) return null;
  usadas.add(mejor.siigoId);
  return { compra: mejor, por: "valor" };
}

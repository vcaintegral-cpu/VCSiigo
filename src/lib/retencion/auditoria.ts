/**
 * Auditoría de retenciones practicadas BAJO la base mínima: facturas de compra de Siigo con retefuente cuya base (la de las líneas que
 * llevan ese impuesto) es menor que la base mínima del concepto del impuesto en la fecha de la factura. Esa retención se practicó de más
 * y hay que corregirla en Siigo. Solo se juzgan impuestos asociados a un concepto con base conocida en esa fecha; el resto se ignora.
 */
import { baseMinima } from "./decidir";
import type { MapeoRetencion, TablaBases } from "./tipos";

type Obj = Record<string, any>;
export type DocCompra = { nombre: string | null; fecha: string | null; nit: string; observaciones?: string | null; items: Obj[] };
export type FilaAuditoria = {
  factura: string; fecha: string; nit: string; proveedor: string; impuestoId: string; impuesto: string; tarifa: number | null;
  base: number; retencion: number; concepto: string; baseMinima: number; observaciones: string;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function retencionesBajoBase(docs: DocCompra[], ctx: { mapeo: MapeoRetencion; tablas: TablaBases[]; nombreImpuesto?: Map<string, string>; proveedor?: Map<string, string> }): FilaAuditoria[] {
  const out: FilaAuditoria[] = [];
  for (const d of docs) {
    if (!d.fecha) continue;
    const porImpuesto = new Map<string, { base: number; valor: number; tarifa: number | null }>();
    for (const it of d.items ?? []) {
      const baseLinea = (Number(it.price) || 0) * (Number(it.quantity) || 1) - (Number(it.discount) || 0);
      for (const t of (it.taxes as Obj[]) ?? []) {
        if (!/retefuente/i.test(String(t.type ?? ""))) continue;
        const id = String(t.id);
        const e = porImpuesto.get(id) ?? porImpuesto.set(id, { base: 0, valor: 0, tarifa: t.percentage == null ? null : Number(t.percentage) }).get(id)!;
        e.base += baseLinea;
        e.valor += Number(t.value) || 0;
      }
    }
    for (const [id, e] of porImpuesto) {
      const m = ctx.mapeo.get(id);
      if (!m?.conceptoId) continue;
      const bm = baseMinima(ctx.tablas, m.conceptoId, d.fecha);
      if (!bm || !(e.base < bm.valor)) continue;
      out.push({
        factura: d.nombre ?? "", fecha: d.fecha, nit: d.nit, proveedor: ctx.proveedor?.get(d.nit) ?? "", impuestoId: id, impuesto: ctx.nombreImpuesto?.get(id) ?? id,
        tarifa: e.tarifa, base: r2(e.base), retencion: r2(e.valor), concepto: m.conceptoId, baseMinima: bm.valor, observaciones: d.observaciones ?? "",
      });
    }
  }
  return out.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
}

/**
 * Facturas que el Procesador XML FE no pudo leer (hoja PENDIENTES del RECIBIDOS).
 * El texto del fallo lo escribe ese programa, no esta app. Aquí se verifica contra el espejo de Siigo si la factura YA está
 * registrada (mismo proveedor y mismo prefijo+número, o los mismos dígitos): si lo está, la excepción se resuelve sola;
 * si no, queda abierta con un mensaje que dice qué hacer (Token DIAN o PDF).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeInvoiceNumber } from "../util/parse";

const digitos = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
const MENSAJE_NO_ENCONTRADA = "El Procesador XML no pudo leer esta factura y tampoco aparece registrada en Siigo: cárguela con el Token DIAN o con el PDF para causarla.";

export async function resolverPendientesProcesador(db: SupabaseClient, orgId: string): Promise<{ revisadas: number; yaEnSiigo: number; sinRegistrar: number }> {
  const { data: abiertas } = await db.from("excepciones").select("id,detalle").eq("org_id", orgId).eq("motivo", "pendiente_procesador").eq("estado", "abierta").limit(2000);
  if (!abiertas?.length) return { revisadas: 0, yaEnSiigo: 0, sinRegistrar: 0 };

  const nits = [...new Set(abiertas.map((x: any) => String(x.detalle?.nit ?? "").replace(/\D/g, "")).filter(Boolean))];
  const porNit = new Map<string, { siigoId: string; nombre: string | null; fecha: string | null; total: number | null; clave: string; dig: string }[]>();
  for (let i = 0; i < nits.length; i += 100) {
    const { data } = await db.from("siigo_documentos").select("siigo_id,nombre,fecha,total,tercero_nit,pi:crudo->provider_invoice").eq("org_id", orgId).eq("tipo", "compra").in("tercero_nit", nits.slice(i, i + 100)).limit(5000);
    for (const x of (data ?? []) as any[]) {
      const num = String(x.pi?.number ?? "");
      if (!num) continue;
      const nit = String(x.tercero_nit);
      (porNit.get(nit) ?? porNit.set(nit, []).get(nit)!).push({ siigoId: x.siigo_id, nombre: x.nombre, fecha: x.fecha, total: x.total == null ? null : Number(x.total), clave: normalizeInvoiceNumber(`${x.pi?.prefix ?? ""}${num}`), dig: digitos(num) });
    }
  }

  let yaEnSiigo = 0, sinRegistrar = 0;
  for (const e of abiertas as any[]) {
    const d = e.detalle ?? {};
    const nit = String(d.nit ?? "").replace(/\D/g, ""), numero = String(d.numero ?? "");
    const clave = normalizeInvoiceNumber(numero), dig = digitos(numero);
    const hallada = (porNit.get(nit) ?? []).find((c) => c.clave === clave || (dig.length >= 4 && c.dig === dig));
    if (hallada) {
      yaEnSiigo++;
      await db.from("excepciones").update({ estado: "resuelta", resuelta_en: new Date().toISOString(), resolucion: { automatica: true, motivo: "ya_en_siigo", siigo: hallada.nombre, fecha: hallada.fecha, total: hallada.total } }).eq("id", e.id);
    } else {
      sinRegistrar++;
      const original = d.motivoProcesador ?? (d.mensaje && d.mensaje !== MENSAJE_NO_ENCONTRADA ? d.mensaje : null);
      await db.from("excepciones").update({ detalle: { ...d, motivoProcesador: original, mensaje: MENSAJE_NO_ENCONTRADA } }).eq("id", e.id);
    }
  }
  return { revisadas: abiertas.length, yaEnSiigo, sinRegistrar };
}

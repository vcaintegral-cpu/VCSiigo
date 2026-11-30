import type { HojaExcel } from "../excel-lector";
import { normalizeHeader } from "../util/parse";
import type { ConceptoBase } from "./tipos";

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.,-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 80);

/**
 * Lee una tabla de bases mínimas desde un Excel. Columnas (cualquier orden, sin importar mayúsculas):
 *   concepto | base_uvt | tarifa_declarante | tarifa_no_declarante | id (opcional) | notas (opcional)
 * Si no hay `id`, se genera a partir del concepto. Las filas sin concepto o sin base_uvt se ignoran y se reportan.
 */
export function leerTablaBases(hoja: HojaExcel): { conceptos: ConceptoBase[]; ignoradas: number[] } {
  const idx = hoja.filas.slice(0, 20).findIndex((f) => { const k = f.map((c) => normalizeHeader(String(c ?? ""))); return k.includes("concepto") && k.includes("baseuvt"); });
  if (idx < 0) throw new Error('El Excel debe tener las columnas "concepto" y "base_uvt" (y opcionalmente tarifa_declarante, tarifa_no_declarante, id, notas)');
  const col: Record<string, number> = {};
  hoja.filas[idx]!.forEach((c, i) => { const k = normalizeHeader(String(c ?? "")); if (k && col[k] === undefined) col[k] = i; });
  const conceptos: ConceptoBase[] = [], ignoradas: number[] = [], usados = new Set<string>();
  hoja.filas.slice(idx + 1).forEach((f, i) => {
    const nombre = String(f[col["concepto"]!] ?? "").trim();
    const base = num(f[col["baseuvt"]!]);
    if (!nombre && base === null) return; // fila vacía
    if (!nombre || base === null || base < 0) { ignoradas.push(idx + 2 + i); return; }
    let id = col["id"] !== undefined ? String(f[col["id"]] ?? "").trim() : "";
    id = id || slug(nombre);
    while (usados.has(id)) id += "_2";
    usados.add(id);
    conceptos.push({ id, concepto: nombre, base_uvt: base, tarifa_declarante: num(f[col["tarifadeclarante"] ?? -1]), tarifa_no_declarante: num(f[col["tarifanodeclarante"] ?? -1]), notas: col["notas"] !== undefined ? String(f[col["notas"]] ?? "").trim() || null : null });
  });
  return { conceptos, ignoradas };
}

import { describe, expect, it } from "vitest";
import { resolverPendientesProcesador } from "../src/lib/compras/pendientes";

/** Base simulada mínima: cada from(tabla) devuelve una cadena que ignora filtros y resuelve con las filas de esa tabla. */
function fakeDb(tablas: Record<string, any[]>) {
  const updates: { id: string; patch: any }[] = [];
  const db: any = {
    from(t: string) {
      const q: any = {
        select: () => q, eq: () => q, in: () => q, limit: () => q,
        update: (patch: any) => ({ eq: (_c: string, id: string) => { updates.push({ id, patch }); return Promise.resolve({ error: null }); } }),
        then: (ok: any) => ok({ data: tablas[t] ?? [], error: null }),
      };
      return q;
    },
  };
  return { db, updates };
}

const pend = (id: string, numero: string, nit: string, extra: any = {}) => ({ id, detalle: { numero, nit, mensaje: "fallo del procesador", motivoProcesador: "fallo del procesador", ...extra } });

describe("resolverPendientesProcesador", () => {
  it("resuelve la que ya está en Siigo (prefijo+número normalizado) y deja abierta la que no", async () => {
    const { db, updates } = fakeDb({
      excepciones: [pend("a", "Q5F6400986", "900276962"), pend("b", "FE55132", "70550261")],
      siigo_documentos: [{ siigo_id: "s1", nombre: "FC-1-100", fecha: "2026-11-05", total: 1000, tercero_nit: "900276962", pi: { prefix: "Q5F6", number: "400986" } }],
    });
    const r = await resolverPendientesProcesador(db, "org");
    expect(r).toEqual({ revisadas: 2, yaEnSiigo: 1, sinRegistrar: 1 });
    const a = updates.find((u) => u.id === "a")!.patch, b = updates.find((u) => u.id === "b")!.patch;
    expect(a.estado).toBe("resuelta");
    expect(a.resolucion.siigo).toBe("FC-1-100");
    expect(b.detalle.mensaje).toMatch(/Token DIAN/);
    expect(b.detalle.motivoProcesador).toBe("fallo del procesador");
  });

  it("no cruza proveedores distintos aunque el número coincida", async () => {
    const { db, updates } = fakeDb({
      excepciones: [pend("a", "A09861098", "860016640")],
      siigo_documentos: [{ siigo_id: "s1", nombre: "FC-1-7", fecha: "2026-11-05", total: 1, tercero_nit: "999999999", pi: { prefix: "A", number: "09861098" } }],
    });
    const r = await resolverPendientesProcesador(db, "org");
    expect(r.yaEnSiigo).toBe(0);
    expect(updates[0]!.patch.estado).toBeUndefined();
  });

  it("sin excepciones abiertas no hace nada", async () => {
    const { db, updates } = fakeDb({ excepciones: [] });
    expect(await resolverPendientesProcesador(db, "org")).toEqual({ revisadas: 0, yaEnSiigo: 0, sinRegistrar: 0 });
    expect(updates).toHaveLength(0);
  });
});

import { describe, expect, it, vi } from "vitest";
import { SiigoClient } from "../src/lib/siigo";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("SiigoClient", () => {
  it("autentica con Partner-Id, cachea el token y lo renueva ante 401", async () => {
    let auths = 0;
    const f = vi.fn(async (url: any, init: any) => {
      if (String(url).endsWith("/auth")) {
        auths++;
        expect(init.headers["Partner-Id"]).toBe("miapp");
        return json({ access_token: `tok${auths}`, expires_in: 86400 });
      }
      expect(init.headers["Partner-Id"]).toBe("miapp");
      if (init.headers.Authorization === "tok1") return json({}, 401);
      return json({ results: [{ id: 1 }], pagination: { page: 1, page_size: 100, total_results: 1 } });
    });
    const c = new SiigoClient({ username: "u", accessKey: "k", partnerId: "miapp", minIntervalMs: 0, fetchImpl: f as any });
    const r = await c.page("/v1/customers", 1);
    expect(r.results).toHaveLength(1);
    expect(auths).toBe(2);
    await c.get("/v1/customers");
    expect(auths).toBe(2);
  });

  it("pagina hasta agotar resultados", async () => {
    const f = vi.fn(async (url: any) => {
      if (String(url).endsWith("/auth")) return json({ access_token: "t", expires_in: 86400 });
      const p = Number(new URL(String(url)).searchParams.get("page"));
      return json({ results: Array(p < 3 ? 2 : 1).fill({ id: p }), pagination: { total_results: 5 } });
    });
    const c = new SiigoClient({ username: "u", accessKey: "k", partnerId: "p", minIntervalMs: 0, fetchImpl: f as any });
    let n = 0;
    for await (const { items } of c.paginate("/v1/x", {}, 2)) n += items.length;
    expect(n).toBe(5);
  });
});

describe("ritmo de peticiones", () => {
  it("peticiones concurrentes se espacian al menos el intervalo mínimo", async () => {
    const marcas: number[] = [];
    const f = vi.fn(async (url: any) => {
      if (String(url).endsWith("/auth")) return json({ access_token: "t", expires_in: 86400 });
      marcas.push(Date.now());
      return json({ results: [], pagination: { total_results: 0 } });
    });
    const c = new SiigoClient({ username: "u", accessKey: "k", partnerId: "p", minIntervalMs: 60, fetchImpl: f as any });
    await Promise.all([c.get("/v1/a"), c.get("/v1/b"), c.get("/v1/c")]);
    expect(marcas).toHaveLength(3);
    expect(marcas[1]! - marcas[0]!).toBeGreaterThanOrEqual(50);
    expect(marcas[2]! - marcas[1]!).toBeGreaterThanOrEqual(50);
  });
});

describe("prueba de conexión", () => {
  it("usa un endpoint que no exige parámetros (document-types sin type da 400)", async () => {
    const rutas: string[] = [];
    const f = vi.fn(async (url: any) => {
      const u = new URL(String(url));
      if (u.pathname === "/auth") return json({ access_token: "t", expires_in: 86400 });
      rutas.push(u.pathname + u.search);
      if (u.pathname === "/v1/document-types" && !u.searchParams.get("type")) return json({ Status: 400 }, 400);
      return json({ results: [{ id: 1 }], pagination: { total_results: 1 } });
    });
    const c = new SiigoClient({ username: "u", accessKey: "k", partnerId: "p", minIntervalMs: 0, fetchImpl: f as any });
    await expect(c.probar()).resolves.toMatchObject({ ok: true, impuestos: 1 });
    expect(rutas.some((r) => r.startsWith("/v1/document-types"))).toBe(false);
  });
});

import { sincronizarTiposComprobante, TIPOS_COMPROBANTE } from "../src/lib/learning/train";
describe("tipos de comprobante", () => {
  it("pide cada clase con su parámetro type (sin él Siigo responde 400) y guarda las banderas en crudo", async () => {
    const pedidos: string[] = [];
    const siigo = { get: async (_ruta: string, q: any) => { pedidos.push(q?.type); return q?.type === "NC" ? [] : [{ id: 1, code: "1", name: "x", type: q.type, active: true, automatic_number: true }]; } };
    const filas: any[] = [];
    const db = { from: () => ({ upsert: async (f: any[]) => { filas.push(...f); return { error: null }; } }) };
    const n = await sincronizarTiposComprobante(db as any, siigo as any, "org1");
    expect(pedidos).toEqual([...TIPOS_COMPROBANTE]);
    expect(n).toBe(TIPOS_COMPROBANTE.length - 1);
    expect(filas[0]).toMatchObject({ org_id: "org1", siigo_id: "1", tipo: "FV", consecutivo_automatico: true, crudo: { active: true } });
  });
});

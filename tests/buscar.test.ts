import { describe, expect, it } from "vitest";
import { buscarCompraEnSiigo, indexarComprasSiigo, type CompraSiigo } from "../src/lib/compras/buscar";
import { leerTodo } from "../src/lib/compras/procesar";

const c = (id: string, nit: string, o: Partial<CompraSiigo> = {}): CompraSiigo => ({ siigoId: id, nit, fecha: "2026-11-05", total: 119000, prefijo: "FE", numero: "1234", items: [], ...o });
const f = (o: Partial<{ emisorNit: string; prefijo: string; numero: string; fecha: string; total: number }> = {}) => ({ emisorNit: "800111222", prefijo: "FE", numero: "1234", fecha: "2026-11-05", total: 119000, ...o });

describe("buscar la factura en las compras de Siigo", () => {
  it("por número (FE-1234 = FE1234) del mismo proveedor", () => {
    const ix = indexarComprasSiigo([c("a", "800111222", { prefijo: "FE-", numero: "1234" })]);
    expect(buscarCompraEnSiigo(f(), ix, new Set())).toMatchObject({ por: "numero", compra: { siigoId: "a" } });
    expect(buscarCompraEnSiigo(f({ emisorNit: "999" }), ix, new Set())).toBeNull(); // otro proveedor
  });
  it("por valor y fecha cuando la persona no digitó el número del proveedor", () => {
    const ix = indexarComprasSiigo([c("b", "800111222", { prefijo: "", numero: "", fecha: "2026-11-10" })]);
    expect(buscarCompraEnSiigo(f(), ix, new Set())).toMatchObject({ por: "valor", compra: { siigoId: "b" } });
  });
  it("por dígitos cuando la persona digitó solo '1234' sin el prefijo FE", () => {
    const ix = indexarComprasSiigo([c("d", "800111222", { prefijo: "", numero: "001234" })]);
    expect(buscarCompraEnSiigo(f(), ix, new Set())).toMatchObject({ por: "digitos", compra: { siigoId: "d" } });
    expect(buscarCompraEnSiigo(f({ fecha: "2026-05-01" }), ix, new Set())).toBeNull(); // fecha muy lejana
  });
  it("no mezcla: valor distinto, fecha lejana o compra de Siigo ya asignada", () => {
    const ix = indexarComprasSiigo([c("b", "800111222", { prefijo: "", numero: "" })]);
    expect(buscarCompraEnSiigo(f({ total: 120500 }), ix, new Set())).toBeNull();
    expect(buscarCompraEnSiigo(f({ fecha: "2026-03-01" }), ix, new Set())).toBeNull();
    const usadas = new Set<string>();
    expect(buscarCompraEnSiigo(f(), ix, usadas)).not.toBeNull();
    expect(buscarCompraEnSiigo(f({ numero: "9999" }), ix, usadas)).toBeNull(); // ya se asignó a otra factura
  });
  it("una compra de Siigo con OTRO número no se confunde por valor", () => {
    const ix = indexarComprasSiigo([c("x", "800111222", { numero: "777" })]);
    expect(buscarCompraEnSiigo(f({ numero: "1234" }), ix, new Set())).toBeNull();
  });
});

describe("lectura paginada (Supabase devuelve máximo 1.000 filas por petición)", () => {
  it("junta todas las páginas y se detiene en la última", async () => {
    const total = 2350, llamadas: [number, number][] = [];
    const filas = await leerTodo<number>(async (a, b) => { llamadas.push([a, b]); return { data: Array.from({ length: Math.max(0, Math.min(b + 1, total) - a) }, (_, i) => a + i), error: null }; });
    expect(filas).toHaveLength(total);
    expect(llamadas).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });
  it("propaga el error de la base de datos", async () => {
    await expect(leerTodo(async () => ({ data: null, error: { message: "boom" } }))).rejects.toThrow("boom");
  });
});

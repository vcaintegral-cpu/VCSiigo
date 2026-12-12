"use client";
import { useCallback, useEffect, useState } from "react";

type Datos = {
  tablas: { year: number; valid_from: string; valid_to: string | null; uvt: number; conceptos: number; source?: string }[];
  conceptos: { id: string; concepto: string; base_uvt: number }[];
  mapeo: { impuesto_id: string; nombre: string; tarifa: number | null; concepto_id: string | null; baseMinima: number | null; candidatos?: { id: string; concepto: string; base_uvt: number }[] }[];
  resumen: { retenible: number; no_retenible: number; desconocido: number; manuales: number };
  condiciones: { nit: string; nombre: string | null; estado: string; motivo: string | null; fuente: string; impuestoId: string | null; evidencia?: { aplicadasSobreBase?: number; omitidasSobreBase?: number; retenidasBajoBase?: number; retenidasBajoBaseDesde?: string; documentos?: number; nota?: string }; responsabilidades: string[]; pista: string | null; alternativas?: string[] }[];
};

const MOTIVOS: Record<string, string> = { autorretenedor: "Autorretenedor", regimen_especial: "Régimen especial (ESAL)", no_sujeto: "No sujeto / Régimen simple", gran_contribuyente: "Gran contribuyente", no_declarante: "No declarante", otro: "Otra condición" };

/** Sección 4: bases mínimas y conceptos, y condición de retención de cada proveedor (aprendida o confirmada). */
export function RetencionPanel({ orgId, puede }: { orgId: string; puede: boolean }) {
  const [d, setD] = useState<Datos | null>(null);
  const [msg, setMsg] = useState("");
  const [auditoria, setAuditoria] = useState<{ desde: string; facturas: number; retencionTotal: number; filas: { factura: string; fecha: string; proveedor: string; nit: string; impuesto: string; base: number; baseMinima: number; retencion: number }[] } | null>(null);
  const [desdeAud, setDesdeAud] = useState("2026-01-01");
  async function auditar() {
    const r = await fetch(`/api/retencion/auditoria?orgId=${orgId}&desde=${desdeAud}`);
    const j = await r.json();
    if (r.ok) setAuditoria(j); else setMsg(`No se pudo auditar: ${j.error}`);
  }
  const [filtro, setFiltro] = useState<"criterio" | "sin_evidencia" | "todos">("criterio");
  const [imp, setImp] = useState({ year: String(new Date().getFullYear()), uvt: "", valid_from: "", valid_to: "" });

  const cargar = useCallback(async () => {
    const r = await fetch(`/api/retencion?orgId=${orgId}`);
    if (r.ok) setD(await r.json());
  }, [orgId]);
  useEffect(() => { const t = setTimeout(cargar, 0); return () => clearTimeout(t); }, [cargar]);

  async function llamar(url: string, metodo: string, cuerpo: unknown, ok: string) {
    const r = await fetch(url, { method: metodo, body: JSON.stringify(cuerpo) });
    const j = await r.json();
    setMsg(r.ok ? ok : `No se pudo: ${j.error}`);
    await cargar();
  }

  async function importar(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    if (!archivo) return;
    const fd = new FormData();
    fd.append("orgId", orgId); fd.append("archivo", archivo);
    Object.entries(imp).forEach(([k, v]) => fd.append(k, v));
    const r = await fetch("/api/retencion/importar", { method: "POST", body: fd });
    const j = await r.json();
    setMsg(r.ok ? `Tabla cargada: ${j.conceptos} conceptos${j.ignoradas?.length ? `; filas ignoradas: ${j.ignoradas.join(", ")}` : ""}` : `No se pudo cargar: ${j.error}`);
    e.target.value = "";
    await cargar();
  }

  // "Poca evidencia" = historial sin suficientes compras sobre la base para decidir: no hace falta confirmarlo ahora; si aparece una
  // compra que alcance la base, la herramienta la detiene y lo pregunta en ese momento. Lo que sí pide criterio ya son los casos con
  // evidencia que se contradice (retenido unas veces y otras no, varios impuestos distintos, impuesto sin concepto).
  const sinEvid = (c: Datos["condiciones"][number]) => c.estado === "desconocido" && (c.evidencia?.nota === "Poca evidencia" ||
    (!c.evidencia?.nota && (c.evidencia?.aplicadasSobreBase ?? 0) + (c.evidencia?.omitidasSobreBase ?? 0) + (c.evidencia?.retenidasBajoBase ?? 0) < 3));
  const criterio = (c: Datos["condiciones"][number]) => c.estado === "desconocido" && !sinEvid(c);
  const todas = d?.condiciones ?? [];
  const nCriterio = todas.filter(criterio).length, nSinEvid = todas.filter(sinEvid).length;
  const lista = todas.filter((c) => filtro === "todos" || (filtro === "criterio" ? criterio(c) : sinEvid(c)))
    .sort((a, b) => (b.evidencia?.documentos ?? 0) - (a.evidencia?.documentos ?? 0));
  return (
    <div className="space-y-3 rounded border p-3 text-xs">
      <h3 className="text-sm font-medium">4. Retención en la fuente: bases mínimas y condición de cada proveedor</h3>
      {!d ? <p>Cargando…</p> : (
        <>
          <p>
            Tablas de bases: {d.tablas.length ? d.tablas.map((t) => `${t.year} desde ${t.valid_from}${t.valid_to ? ` hasta ${t.valid_to}` : ""} (UVT ${t.uvt.toLocaleString("es-CO")}, ${t.conceptos} conceptos)`).join(" · ") : "ninguna cargada"}.
            Proveedores: <b className="text-green-700">{d.resumen.retenible} retenibles</b> · <b>{d.resumen.no_retenible} no retenibles</b> · <b className="text-amber-700">{d.resumen.desconocido} por confirmar</b> ({d.resumen.manuales} confirmados por una persona).
          </p>
          {msg && <p className="rounded bg-gray-100 p-1">{msg}</p>}
          {puede && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => llamar("/api/retencion/sembrar", "POST", { orgId }, "Tabla 2026 de la firma cargada y conceptos sugeridos")} className="rounded border px-2 py-1">Cargar tabla 2026 de la firma</button>
                <span className="text-gray-500">o importar otra desde Excel (concepto, base_uvt, tarifa_declarante, tarifa_no_declarante):</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input className="w-20 rounded border p-1" placeholder="Año" value={imp.year} onChange={(e) => setImp({ ...imp, year: e.target.value })} />
                <input className="w-24 rounded border p-1" placeholder="UVT" value={imp.uvt} onChange={(e) => setImp({ ...imp, uvt: e.target.value })} />
                <input type="date" className="rounded border p-1" title="Vigente desde" value={imp.valid_from} onChange={(e) => setImp({ ...imp, valid_from: e.target.value })} />
                <input type="date" className="rounded border p-1" title="Vigente hasta (opcional)" value={imp.valid_to} onChange={(e) => setImp({ ...imp, valid_to: e.target.value })} />
                <input type="file" accept=".xlsx,.xls" onChange={importar} />
              </div>
            </div>
          )}

          <details open><summary className="cursor-pointer font-medium">Impuestos de retefuente de Siigo y su concepto ({d.mapeo.length})</summary>
            <table className="mt-1 w-full text-left"><thead><tr className="text-gray-500"><th>Impuesto de Siigo</th><th>Tarifa</th><th>Concepto de la tabla</th><th>Base mínima hoy</th></tr></thead><tbody>
              {d.mapeo.map((m) => (
                <tr key={m.impuesto_id} className="border-t">
                  <td>{m.nombre} <span className="text-gray-400">#{m.impuesto_id}</span></td><td>{m.tarifa}%</td>
                  <td>
                    <select disabled={!puede} className="max-w-xs rounded border p-1" value={m.concepto_id ?? ""} onChange={(e) => llamar("/api/retencion/mapeo", "PUT", { orgId, impuestoId: m.impuesto_id, conceptoId: e.target.value }, "Concepto asociado")}>
                      <option value="">(sin concepto: lo decide una persona)</option>
                      {m.candidatos && m.candidatos.length > 0 && (
                        <optgroup label={`Conceptos con tarifa ${m.tarifa}%`}>
                          {m.candidatos.map((c) => <option key={`c-${c.id}`} value={c.id}>{c.concepto.slice(0, 70)} · {c.base_uvt} UVT</option>)}
                        </optgroup>
                      )}
                      <optgroup label="Todos los conceptos">
                        {d.conceptos.map((c) => <option key={c.id} value={c.id}>{c.concepto.slice(0, 70)} · {c.base_uvt} UVT</option>)}
                      </optgroup>
                    </select>
                  </td>
                  <td>{m.baseMinima == null ? "—" : m.baseMinima.toLocaleString("es-CO")}</td>
                </tr>
              ))}</tbody></table>
          </details>

          <details open><summary className="cursor-pointer font-medium">Auditoría: retenciones practicadas bajo la base</summary>
            <p className="my-1 text-gray-600">Facturas de compra de Siigo con retefuente cuya base es menor que la base mínima de su concepto en esa fecha: la retención se practicó de más y hay que corregirla en Siigo.</p>
            <div className="my-1 flex flex-wrap items-center gap-2">
              Desde <input type="date" className="rounded border p-1" value={desdeAud} onChange={(e) => setDesdeAud(e.target.value)} />
              <button className="rounded border px-2 py-1" onClick={auditar}>Auditar</button>
              {auditoria && auditoria.facturas > 0 && <a className="rounded border px-2 py-1 underline" href={`/api/retencion/auditoria?orgId=${orgId}&desde=${desdeAud}&formato=xlsx`}>Descargar Excel</a>}
            </div>
            {auditoria && (
              <div>
                <p><b>{auditoria.facturas}</b> facturas · retención practicada de más (como máximo): <b>${auditoria.retencionTotal.toLocaleString("es-CO")}</b></p>
                <table className="w-full text-left"><thead><tr className="text-gray-500"><th>Factura</th><th>Fecha</th><th>Proveedor</th><th>Impuesto</th><th>Base</th><th>Mínima</th><th>Retención</th></tr></thead><tbody>
                  {auditoria.filas.map((f, i) => <tr key={i} className="border-t"><td>{f.factura}</td><td>{f.fecha}</td><td>{f.proveedor} <span className="text-gray-400">{f.nit}</span></td><td>{f.impuesto}</td><td>{f.base.toLocaleString("es-CO")}</td><td>{f.baseMinima.toLocaleString("es-CO")}</td><td>{f.retencion.toLocaleString("es-CO")}</td></tr>)}
                </tbody></table>
                {auditoria.facturas > auditoria.filas.length && <p className="text-gray-500">Se muestran las {auditoria.filas.length} más recientes; el Excel trae todas.</p>}
              </div>
            )}
          </details>

          <details open><summary className="cursor-pointer font-medium">Condición de los proveedores ({lista.length})</summary>
            <div className="my-1 flex gap-2">
              <button className={`rounded border px-2 py-1 ${filtro === "criterio" ? "bg-gray-200" : ""}`} onClick={() => setFiltro("criterio")}>Necesitan su criterio ({nCriterio})</button>
              <button className={`rounded border px-2 py-1 ${filtro === "sin_evidencia" ? "bg-gray-200" : ""}`} onClick={() => setFiltro("sin_evidencia")}>Sin evidencia suficiente ({nSinEvid})</button>
              <button className={`rounded border px-2 py-1 ${filtro === "todos" ? "bg-gray-200" : ""}`} onClick={() => setFiltro("todos")}>Todos</button>
            </div>
            <table className="w-full text-left"><thead><tr className="text-gray-500"><th>Proveedor</th><th>Estado</th><th>Evidencia</th><th>Pista de Siigo</th><th>Confirmar</th></tr></thead><tbody>
              {lista.map((c) => (
                <tr key={c.nit} className="border-t align-top">
                  <td>{c.nombre ?? ""} <span className="text-gray-400">{c.nit}</span></td>
                  <td>{c.estado}{c.motivo ? ` (${MOTIVOS[c.motivo] ?? c.motivo})` : ""} <span className="text-gray-400">· {c.fuente}</span></td>
                  <td>{c.evidencia?.aplicadasSobreBase != null ? `${c.evidencia.aplicadasSobreBase} con retención` : ""}{c.evidencia?.omitidasSobreBase ? ` · ${c.evidencia.omitidasSobreBase} sobre la base sin retención` : ""}{c.evidencia?.retenidasBajoBase ? ` · ${c.evidencia.retenidasBajoBase} retenidas bajo la base${c.evidencia.retenidasBajoBaseDesde ? ` desde ${c.evidencia.retenidasBajoBaseDesde}` : ""} (¿cambió el criterio o fue un error?)` : ""}{c.evidencia?.nota ? ` · ${c.evidencia.nota}` : ""}{c.alternativas?.length ? <div className="text-gray-600">Se le retiene con: {c.alternativas.join(" · ")}. Cada factura decide el concepto.</div> : null}</td>
                  <td>{c.pista ? MOTIVOS[c.pista] : c.responsabilidades.join(", ")}{c.pista && (c.evidencia?.aplicadasSobreBase ?? 0) >= 3 && <div className="text-amber-700">⚠ Siigo lo marca así y aun así se le retuvo {c.evidencia?.aplicadasSobreBase} veces: verifique el RUT.</div>}</td>
                  <td className="space-x-1">
                    {puede && c.impuestoId && <button className="rounded border px-1" onClick={() => llamar("/api/retencion/condicion", "PUT", { orgId, nit: c.nit, estado: "retenible", impuestoId: c.impuestoId }, "Marcado como retenible")}>Retenible</button>}
                    {puede && (
                      <select className="rounded border p-1" defaultValue="" onChange={(e) => e.target.value && llamar("/api/retencion/condicion", "PUT", { orgId, nit: c.nit, estado: "no_retenible", motivo: e.target.value }, "Marcado como no retenible")}>
                        <option value="">No retenible…</option>
                        {Object.entries(MOTIVOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    )}
                  </td>
                </tr>
              ))}</tbody></table>
          </details>
        </>
      )}
    </div>
  );
}

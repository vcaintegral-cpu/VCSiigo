"use client";
import { useCallback, useEffect, useState } from "react";
import { RetencionPanel } from "./retencion";

type Org = { id: string; nombre: string; nit?: string; rol: string };
type Metricas = {
  corte: string; documentosEntrenamiento: number; documentosPrueba: number; documentosSinLineasEvaluables: number; lineasEvaluadas: number; lineasIvaPorPolitica?: number;
  porRol: Record<string, { lineas: number; cubiertas: number; aciertos: number; precisionCubiertas: number }>;
  calibracion: { desde: number; hasta: number; lineas: number; precision: number }[];
  automatizable: { umbral: number; documentos: number; porcentajeDocumentos: number; precision: number }[];
  peoresTerceros?: { nit: string; lineas: number; errores: number }[];
  erroresFrecuentes?: { rol: string; cuentaBase4: string; tarifa: number | null; predicho: string; real: string; n: number }[];
};
type ResumenCompras = {
  resumen: { borrador: number; listo: number; excepcion: number };
  yaEnSiigo?: { autoErradas?: number; porNumero?: number; porValor?: number; total: number; coinciden: number; autoCorrectas: number; difieren: number; noComparables: number; diferencias: { nit?: string; numero?: string; proveedor?: string; pasariaSola?: boolean; diferencias: string[]; siigo?: Record<string, number>; propuesta?: Record<string, number> }[] };
  porMotivo?: Record<string, number>;
  curva?: { umbral: number; comparables: number; pasan: number; correctas: number; equivocadas: number }[];
  umbralesRetefuente?: { total: number; consistentes: number };
  yaEnSiigoLista?: { numero?: string; proveedor?: string; fecha?: string; total?: number; por?: string | null; resultado?: string | null }[];
  noEncontradasEnSiigo?: { numero?: string; proveedor?: string; fecha?: string; total?: number; estado?: string }[];
  excepciones: { id: string; motivo: string; mensaje?: string; lineaNro?: number | null; opciones?: { valor: string; confianza: number; evidencia: number }[] | null; doc?: { nit?: string; numero?: string; proveedor?: string; fecha?: string; total?: number } }[];
  avisosNotasCredito: { numero?: string; nit?: string; proveedor?: string; total?: number; fecha?: string }[];
};
type Job = { id: number; tipo: string; estado: string; intentos: number; ultimo_error: string | null; creado_en: string; terminado_en: string | null };

const NOMBRES: Record<string, string> = {
  "sync.maestros": "Catálogos (terceros, impuestos, tipos…)",
  "sync.balance": "Balance y plan de cuentas",
  "entrenamiento.paso": "Descarga del histórico",
  "sync.incremental": "Sincronización de novedades",
  "aprendizaje.reconstruir": "Reglas aprendidas",
  "backtest.ejecutar": "Medición de acierto (backtest)",
  "compras.proponer": "Propuesta de compras (modo sombra)",
};

export function PanelSiigo({ org }: { org: Org }) {
  const [f, setF] = useState({ username: "", accessKey: "" });
  const [desde, setDesde] = useState(`${new Date().getFullYear() - 1}-01-01`);
  const [msg, setMsg] = useState<string>("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [compras, setCompras] = useState<ResumenCompras | null>(null);
  const [bt, setBt] = useState<{ creado_en: string; metricas: Metricas } | null>(null);

  const cargar = useCallback(async () => {
    const r = await fetch(`/api/jobs?orgId=${org.id}`);
    if (r.ok) setJobs((await r.json()).jobs);
    const b = await fetch(`/api/backtest?orgId=${org.id}`);
    if (b.ok) setBt((await b.json()).backtest);
    const c = await fetch(`/api/compras?orgId=${org.id}`);
    if (c.ok) setCompras(await c.json());
  }, [org.id]);
  useEffect(() => {
    const inicial = setTimeout(cargar, 0);
    const t = setInterval(cargar, 5000);
    return () => { clearTimeout(inicial); clearInterval(t); };
  }, [cargar]);

  async function probar() {
    setBusy(true);
    const r = await fetch("/api/siigo/probar", { method: "POST", body: JSON.stringify({ orgId: org.id, ...f }) });
    const j = await r.json();
    setMsg(r.ok ? "Conexión con Siigo correcta. Credenciales guardadas cifradas." : `No se pudo conectar: ${j.error ?? r.status}`);
    setBusy(false);
  }

  async function encolar(tipo: string, payload: Record<string, unknown> = {}) {
    setBusy(true);
    const r = await fetch("/api/jobs", { method: "POST", body: JSON.stringify({ orgId: org.id, tipo, payload }) });
    const j = await r.json();
    setMsg(r.ok ? `Encolado: ${NOMBRES[tipo]}. El trabajador lo ejecuta en segundo plano; puede cerrar esta página.` : `No se encoló: ${j.error}`);
    await cargar();
    setBusy(false);
  }

  async function subirRecibidos(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    if (!archivo) return;
    setBusy(true);
    const fd = new FormData();
    fd.append("orgId", org.id);
    fd.append("archivo", archivo);
    const r = await fetch("/api/ingesta/recibidos", { method: "POST", body: fd });
    const j = await r.json();
    setMsg(r.ok ? `RECIBIDOS leído: ${j.facturas} facturas (${j.nuevas} nuevas, ${j.yaCargadas} ya cargadas), ${j.notasCredito} notas crédito, ${j.pendientes} pendientes del procesador. Calculando propuestas…` : `No se pudo leer el archivo: ${j.error}`);
    e.target.value = "";
    await cargar();
    setBusy(false);
  }

  const puede = org.rol !== "auxiliar";
  return (
    <section className="space-y-4 rounded border p-4">
      <h2 className="font-medium">{org.nombre} <span className="text-sm text-gray-500">({org.rol})</span></h2>

      {org.rol === "admin" && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">1. Conexión con Siigo (solo lectura por ahora)</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <input className="rounded border p-2" placeholder="Usuario API Siigo" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
            <input className="rounded border p-2" placeholder="Access key" type="password" value={f.accessKey} onChange={(e) => setF({ ...f, accessKey: e.target.value })} />
          </div>
          <p className="text-xs text-gray-500">El Partner-Id lo define el servidor (igual para todas las empresas).</p>
          <button disabled={busy} onClick={probar} className="rounded bg-black px-3 py-2 text-white disabled:opacity-50">Guardar y probar conexión</button>
        </div>
      )}

      {puede && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">2. Preparar la empresa (todo es lectura en Siigo)</h3>
          <div className="flex flex-wrap gap-2">
            <button disabled={busy} onClick={() => encolar("sync.maestros")} className="rounded border px-3 py-2 disabled:opacity-50">Catálogos</button>
            <button disabled={busy} onClick={() => encolar("sync.balance")} className="rounded border px-3 py-2 disabled:opacity-50">Balance y plan de cuentas</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm">Histórico desde</label>
            <input type="date" className="rounded border p-2" value={desde} onChange={(e) => setDesde(e.target.value)} />
            <button disabled={busy} onClick={() => encolar("entrenamiento.paso", { desde, reiniciar: true })} className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50">Descargar histórico y aprender</button>
            <button disabled={busy} onClick={() => encolar("backtest.ejecutar")} className="rounded border px-3 py-2 disabled:opacity-50" title="Mide cuántas veces habría acertado el motor en compras y documentos soporte ya contabilizados. No envía nada a Siigo.">Medir acierto</button>
            <button disabled={busy} onClick={() => encolar("aprendizaje.reconstruir")} className="rounded border px-3 py-2 disabled:opacity-50" title="Vuelve a calcular las reglas con lo ya descargado, sin llamar a Siigo">Reconstruir reglas</button>
          </div>
        </div>
      )}

      {puede && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">3. Compras desde el RECIBIDOS (modo sombra: no se envía nada a Siigo)</h3>
          <div className="flex flex-wrap items-center gap-2">
            <input type="file" accept=".xlsx,.xls" disabled={busy} onChange={subirRecibidos} className="text-sm" />
            <button disabled={busy} onClick={() => encolar("compras.proponer")} className="rounded border px-3 py-2 text-sm disabled:opacity-50">Recalcular propuestas</button>
          </div>
        </div>
      )}

      {puede && <RetencionPanel orgId={org.id} puede={org.rol !== "auxiliar"} />}

      {msg && <p className="rounded bg-gray-100 p-2 text-sm">{msg}</p>}

      {compras && (compras.resumen.listo + compras.resumen.excepcion + compras.resumen.borrador > 0 || compras.avisosNotasCredito.length > 0) && (
        <div className="space-y-2 rounded border p-3 text-xs">
          <h3 className="text-sm font-medium">Compras cargadas</h3>
          <p>
            <span className="text-green-700">{compras.resumen.listo} listas</span> · <span className="text-red-700">{compras.resumen.excepcion} con excepciones</span> · {compras.resumen.borrador} por calcular
          </p>
          {compras.yaEnSiigo && compras.yaEnSiigo.total > 0 && (
            <div className="rounded bg-blue-50 p-2">
              <p className="font-medium text-blue-900">Ya contabilizadas en Siigo: {compras.yaEnSiigo.total}. Comparadas con lo que el motor habría propuesto:</p>
              <p>{compras.yaEnSiigo.coinciden} coinciden ({Math.round((compras.yaEnSiigo.coinciden / Math.max(compras.yaEnSiigo.total - compras.yaEnSiigo.noComparables, 1)) * 100)}% de las comparables) · <b>{compras.yaEnSiigo.autoCorrectas} habrían pasado solas y correctas</b>{compras.yaEnSiigo.autoErradas ? <b className="text-red-700"> y {compras.yaEnSiigo.autoErradas} solas pero equivocadas</b> : null} · {compras.yaEnSiigo.difieren} difieren · {compras.yaEnSiigo.noComparables} no comparables (inventario)</p>
              {compras.yaEnSiigo.diferencias.length > 0 && (
                <details><summary className="cursor-pointer">Dónde difiere ({compras.yaEnSiigo.diferencias.length})</summary>
                  <ul className="mt-1 list-disc pl-4">{compras.yaEnSiigo.diferencias.map((d, i) => <li key={i}>{d.numero} · {d.proveedor ?? d.nit}{d.pasariaSola ? " [habría pasado sola]" : ""}: {d.diferencias.join("; ")}{d.siigo ? <span className="text-gray-500"> · Siigo {Object.entries(d.siigo).map(([c, v]) => `${c}=${Math.round(v)}`).join(", ")} · propuesta {Object.entries(d.propuesta ?? {}).map(([c, v]) => `${c}=${Math.round(v)}`).join(", ")}</span> : null}</li>)}</ul>
                </details>
              )}
            </div>
          )}
          {compras.curva && compras.curva[0] && compras.curva[0].comparables > 0 && (
            <div className="rounded bg-green-50 p-2">
              <p className="font-medium">Si exigiéramos esta confianza, de las {compras.curva[0].comparables} compras comparables (datos reales del mes):</p>
              <table className="mt-1 w-full text-left"><thead><tr className="text-gray-500"><th>Confianza ≥</th><th>Pasarían solas</th><th>Correctas</th><th>Equivocadas</th></tr></thead><tbody>
                {compras.curva.map((c) => (
                  <tr key={c.umbral} className="border-t"><td>{Math.round(c.umbral * 100)}%</td><td>{c.pasan}</td><td className="text-green-700">{c.correctas}</td><td className={c.equivocadas ? "font-bold text-red-700" : ""}>{c.equivocadas}</td></tr>
                ))}</tbody></table>
              {compras.umbralesRetefuente && <p className="mt-1 text-gray-600">Reglas de retefuente por base: {compras.umbralesRetefuente.total} proveedores ({compras.umbralesRetefuente.consistentes} consistentes). Si dice 0, falta pulsar «Reconstruir reglas».</p>}
            </div>
          )}
          {compras.noEncontradasEnSiigo && compras.noEncontradasEnSiigo.length > 0 && (
            <details open><summary className="cursor-pointer font-medium">NO encontradas en Siigo ({compras.noEncontradasEnSiigo.length}): verifique si de verdad faltan</summary>
              <ul className="mt-1 columns-2">{compras.noEncontradasEnSiigo.map((n, i) => <li key={i}>{n.numero} · {n.proveedor} · {n.fecha} · {n.total?.toLocaleString("es-CO")} <span className="text-gray-500">({n.estado})</span></li>)}</ul>
            </details>
          )}
          {compras.yaEnSiigoLista && compras.yaEnSiigoLista.length > 0 && (
            <details><summary className="cursor-pointer">Ya registradas en Siigo ({compras.yaEnSiigoLista.length}; {compras.yaEnSiigo?.porNumero ?? 0} por número, {compras.yaEnSiigo?.porValor ?? 0} por valor y fecha, el resto por dígitos del número)</summary>
              <ul className="mt-1 columns-2">{compras.yaEnSiigoLista.map((n, i) => <li key={i}>{n.numero} · {n.proveedor} · {n.fecha} · {n.por === "valor" ? "por valor" : n.por === "digitos" ? "por dígitos del número" : "por número"} · {n.resultado ?? ""}</li>)}</ul>
            </details>
          )}
          {compras.porMotivo && Object.keys(compras.porMotivo).length > 0 && (
            <p>Excepciones por motivo: {Object.entries(compras.porMotivo).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m} (${n})`).join(" · ")}</p>
          )}
          {compras.avisosNotasCredito.length > 0 && (
            <div className="rounded bg-amber-50 p-2">
              <p className="font-medium text-amber-800">Aviso: {compras.avisosNotasCredito.length} nota(s) crédito de proveedor para registrar manualmente en Siigo (para que todo cruce al 100 %)</p>
              <ul className="mt-1 list-disc pl-4">{compras.avisosNotasCredito.map((n, i) => <li key={i}>{n.numero} · {n.proveedor ?? n.nit} · {n.fecha} · {n.total?.toLocaleString("es-CO")}</li>)}</ul>
            </div>
          )}
          {compras.excepciones.length > 0 && (
            <details open><summary className="cursor-pointer">Excepciones por revisar ({compras.excepciones.length})</summary>
              <table className="mt-1 w-full text-left"><thead><tr className="text-gray-500"><th>Factura</th><th>Proveedor</th><th>Motivo</th><th>Detalle</th><th>Opciones</th></tr></thead><tbody>
                {compras.excepciones.map((e) => (
                  <tr key={e.id} className="border-t align-top">
                    <td>{e.doc?.numero}</td><td>{e.doc?.proveedor ?? e.doc?.nit}</td><td>{e.motivo}</td>
                    <td>{e.lineaNro ? `L${e.lineaNro}: ` : ""}{e.mensaje}</td>
                    <td>{e.opciones?.map((o) => `${o.valor} (${Math.round(o.confianza * 100)}%, ${o.evidencia})`).join(" · ")}</td>
                  </tr>
                ))}</tbody></table>
            </details>
          )}
        </div>
      )}

      {bt && (
        <div className="space-y-2 rounded border bg-gray-50 p-3 text-xs">
          <h3 className="text-sm font-medium">Acierto del motor (corte {bt.metricas.corte})</h3>
          <p>Entrenó con {bt.metricas.documentosEntrenamiento} documentos y probó con {bt.metricas.documentosPrueba} posteriores ({bt.metricas.lineasEvaluadas} líneas evaluadas{bt.metricas.lineasIvaPorPolitica ? `, ${bt.metricas.lineasIvaPorPolitica} líneas de IVA fijadas por la política de la empresa` : ""}; {bt.metricas.documentosSinLineasEvaluables} documentos sin líneas evaluables).</p>
          <table className="w-full text-left"><thead><tr className="text-gray-500"><th>Qué se predice</th><th>Líneas</th><th>Con regla</th><th>Acierto (con regla)</th></tr></thead><tbody>
            {Object.entries(bt.metricas.porRol).map(([rol, v]) => (
              <tr key={rol} className="border-t"><td>{rol}</td><td>{v.lineas}</td><td>{Math.round((v.cubiertas / Math.max(v.lineas, 1)) * 100)}%</td><td>{Math.round(v.precisionCubiertas * 100)}%</td></tr>
            ))}</tbody></table>
          <table className="w-full text-left"><thead><tr className="text-gray-500"><th>Si exigimos confianza ≥</th><th>Documentos que irían solos</th><th>Precisión de esos documentos</th></tr></thead><tbody>
            {bt.metricas.automatizable.map((a) => (
              <tr key={a.umbral} className="border-t"><td>{Math.round(a.umbral * 100)}%</td><td>{Math.round(a.porcentajeDocumentos * 100)}% ({a.documentos})</td><td>{Math.round(a.precision * 100)}%</td></tr>
            ))}</tbody></table>
          {bt.metricas.erroresFrecuentes && bt.metricas.erroresFrecuentes.length > 0 && (
            <details open><summary className="cursor-pointer">Errores más repetidos (qué predijo → qué era)</summary>
              <table className="mt-1 w-full text-left"><thead><tr className="text-gray-500"><th>Qué</th><th>Cuenta</th><th>Tarifa</th><th>Predijo</th><th>Era</th><th>Veces</th></tr></thead><tbody>
                {bt.metricas.erroresFrecuentes.map((e, i) => (
                  <tr key={i} className="border-t"><td>{e.rol}</td><td>{e.cuentaBase4}</td><td>{e.tarifa ?? ""}</td><td>{e.predicho}</td><td>{e.real}</td><td>{e.n}</td></tr>
                ))}</tbody></table>
            </details>
          )}
          {bt.metricas.peoresTerceros && bt.metricas.peoresTerceros.length > 0 && (
            <details><summary className="cursor-pointer">Terceros donde más se equivoca ({bt.metricas.peoresTerceros.length})</summary>
              <ul className="mt-1 columns-2">{bt.metricas.peoresTerceros.map((t) => <li key={t.nit}>{t.nit}: {t.errores} de {t.lineas} líneas</li>)}</ul>
            </details>
          )}
        </div>
      )}

      <div>
        <h3 className="mb-1 text-sm font-medium">Trabajos recientes</h3>
        <table className="w-full text-left text-xs">
          <thead><tr className="text-gray-500"><th>#</th><th>Trabajo</th><th>Estado</th><th>Intentos</th><th>Detalle</th></tr></thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className="border-t">
                <td>{j.id}</td><td>{NOMBRES[j.tipo] ?? j.tipo}</td>
                <td className={j.estado === "ok" ? "text-green-700" : j.estado === "muerto" || j.ultimo_error ? "text-red-700" : ""}>{j.estado}</td>
                <td>{j.intentos}</td><td className="max-w-xs truncate" title={j.ultimo_error ?? ""}>{j.ultimo_error ?? ""}</td>
              </tr>
            ))}
            {jobs.length === 0 && <tr><td colSpan={5} className="py-2 text-gray-500">Sin trabajos todavía.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

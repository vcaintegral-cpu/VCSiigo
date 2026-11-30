"use client";
import { useCallback, useEffect, useState } from "react";

type Org = { id: string; nombre: string; nit?: string; rol: string };
type Metricas = {
  corte: string; documentosEntrenamiento: number; documentosPrueba: number; documentosSinLineasEvaluables: number; lineasEvaluadas: number; lineasIvaPorPolitica?: number;
  porRol: Record<string, { lineas: number; cubiertas: number; aciertos: number; precisionCubiertas: number }>;
  calibracion: { desde: number; hasta: number; lineas: number; precision: number }[];
  automatizable: { umbral: number; documentos: number; porcentajeDocumentos: number; precision: number }[];
  peoresTerceros?: { nit: string; lineas: number; errores: number }[];
  erroresFrecuentes?: { rol: string; cuentaBase4: string; tarifa: number | null; predicho: string; real: string; n: number }[];
};
type Job = { id: number; tipo: string; estado: string; intentos: number; ultimo_error: string | null; creado_en: string; terminado_en: string | null };

const NOMBRES: Record<string, string> = {
  "sync.maestros": "Catálogos (terceros, impuestos, tipos…)",
  "sync.balance": "Balance y plan de cuentas",
  "entrenamiento.paso": "Descarga del histórico",
  "sync.incremental": "Sincronización de novedades",
  "aprendizaje.reconstruir": "Reglas aprendidas",
  "backtest.ejecutar": "Medición de acierto (backtest)",
};

export function PanelSiigo({ org }: { org: Org }) {
  const [f, setF] = useState({ username: "", accessKey: "" });
  const [desde, setDesde] = useState(`${new Date().getFullYear() - 1}-01-01`);
  const [msg, setMsg] = useState<string>("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [bt, setBt] = useState<{ creado_en: string; metricas: Metricas } | null>(null);

  const cargar = useCallback(async () => {
    const r = await fetch(`/api/jobs?orgId=${org.id}`);
    if (r.ok) setJobs((await r.json()).jobs);
    const b = await fetch(`/api/backtest?orgId=${org.id}`);
    if (b.ok) setBt((await b.json()).backtest);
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

      {msg && <p className="rounded bg-gray-100 p-2 text-sm">{msg}</p>}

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

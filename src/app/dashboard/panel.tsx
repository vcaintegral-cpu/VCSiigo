"use client";
import { useCallback, useEffect, useState } from "react";

type Org = { id: string; nombre: string; nit?: string; rol: string };
type Job = { id: number; tipo: string; estado: string; intentos: number; ultimo_error: string | null; creado_en: string; terminado_en: string | null };

const NOMBRES: Record<string, string> = {
  "sync.maestros": "Catálogos (terceros, impuestos, tipos…)",
  "sync.balance": "Balance y plan de cuentas",
  "entrenamiento.paso": "Descarga del histórico",
  "sync.incremental": "Sincronización de novedades",
  "aprendizaje.reconstruir": "Reglas aprendidas",
};

export function PanelSiigo({ org }: { org: Org }) {
  const [f, setF] = useState({ username: "", accessKey: "" });
  const [desde, setDesde] = useState(`${new Date().getFullYear() - 1}-01-01`);
  const [msg, setMsg] = useState<string>("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);

  const cargar = useCallback(async () => {
    const r = await fetch(`/api/jobs?orgId=${org.id}`);
    if (r.ok) setJobs((await r.json()).jobs);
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
            <button disabled={busy} onClick={() => encolar("aprendizaje.reconstruir")} className="rounded border px-3 py-2 disabled:opacity-50" title="Vuelve a calcular las reglas con lo ya descargado, sin llamar a Siigo">Reconstruir reglas</button>
          </div>
        </div>
      )}

      {msg && <p className="rounded bg-gray-100 p-2 text-sm">{msg}</p>}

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

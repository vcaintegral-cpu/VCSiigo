import type { SupabaseClient } from "@supabase/supabase-js";

/** ¿`ahora` cae dentro de la ventana [inicio, fin) en la zona horaria dada? Admite ventanas que cruzan la medianoche. */
export function enVentana(ahora: Date, inicio: string, fin: string, tz = "America/Bogota"): boolean {
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ahora);
  const a = inicio.slice(0, 5), b = fin.slice(0, 5);
  return a <= b ? hm >= a && hm < b : hm >= a || hm < b;
}

export const diaLocal = (ahora: Date, tz = "America/Bogota") => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(ahora); // YYYY-MM-DD

type CfgEmpresa = { org_id: string; hora_inicio?: string | null; hora_fin?: string | null };

/**
 * Decide a qué empresas encolar la sincronización nocturna: dentro de su ventana horaria, CON credenciales de Siigo
 * guardadas y que no tengan ya el trabajo de hoy. (Antes se encolaba también sin credenciales y el trabajo moría tras 5 intentos.)
 */
export function empresasPorProgramar(cfgs: CfgEmpresa[], conCredenciales: Set<string>, yaProgramadas: Set<string>, ahora: Date): string[] {
  return cfgs
    .filter((c) => conCredenciales.has(c.org_id))
    .filter((c) => enVentana(ahora, c.hora_inicio ?? "18:00", c.hora_fin ?? "07:00"))
    .filter((c) => !yaProgramadas.has(`sync:${c.org_id}:${diaLocal(ahora)}`))
    .map((c) => c.org_id);
}

/**
 * Encola, una vez por noche y por empresa, la sincronización de lectura.
 * (El envío a Siigo del piloto automático es independiente y sigue apagado hasta activar `piloto_activo`.)
 */
export async function programar(db: SupabaseClient, ahora = new Date()) {
  const { data: cfgs } = await db.from("empresa_config").select("org_id,hora_inicio,hora_fin").eq("sync_activo", true);
  if (!cfgs?.length) return 0;
  const { data: creds } = await db.from("siigo_credenciales").select("org_id");
  const dia = diaLocal(ahora);
  const claves = cfgs.map((c) => `sync:${c.org_id}:${dia}`);
  const { data: ya } = await db.from("jobs").select("clave_unica").in("clave_unica", claves);
  const elegidas = empresasPorProgramar(cfgs, new Set((creds ?? []).map((c) => c.org_id)), new Set((ya ?? []).map((j) => j.clave_unica as string)), ahora);
  let encolados = 0;
  for (const orgId of elegidas) {
    const { error } = await db.from("jobs").insert({ org_id: orgId, tipo: "sync.incremental", payload: {}, clave_unica: `sync:${orgId}:${dia}` });
    if (!error) encolados++;
  }
  return encolados;
}

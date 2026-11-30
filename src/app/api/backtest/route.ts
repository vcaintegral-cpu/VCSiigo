import { NextResponse } from "next/server";
import { exigirRol } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Último backtest de la empresa. GET ?orgId= */
export async function GET(req: Request) {
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId obligatorio" }, { status: 400 });
  const g = await exigirRol(orgId, ["admin", "contador", "auxiliar"]);
  if ("error" in g) return g.error;
  const { data } = await supabaseAdmin().from("backtests").select("creado_en,corte,metricas").eq("org_id", orgId).order("creado_en", { ascending: false }).limit(1).maybeSingle();
  return NextResponse.json({ backtest: data ?? null });
}

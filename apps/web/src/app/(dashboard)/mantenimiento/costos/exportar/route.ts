import { localDate, yearSummary } from "@bitacora/maintenance";
import type { NextRequest } from "next/server";
import { loadCostInputs } from "@/lib/costs-data";
import { costsCsv } from "@/lib/costs-export";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** CSV of the cost report for ?anio (owners only). */
export async function GET(request: NextRequest) {
  const m = await requireMembership();
  if (m.role !== "owner") return new Response("Solo el dueño", { status: 403 });
  const year = Number(request.nextUrl.searchParams.get("anio"));
  const current = Number(localDate(Date.now(), m.timezone).slice(0, 4));
  if (!Number.isInteger(year) || year < 2000 || year > current + 1) return new Response("Año no válido", { status: 400 });

  const inputs = await loadCostInputs(await createClient(), m.orgId, year, m.timezone);
  return new Response(costsCsv(yearSummary(inputs, year, m.timezone)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="costos-por-maquina-${year}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

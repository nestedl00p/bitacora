import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { appOrigin } from "@/lib/origin";
import { labelSheet } from "@/lib/qr/labels";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** PDF sheet of QR labels: every active machine, or just ?id=… */
export async function GET(request: NextRequest) {
  const m = await requireMembership();
  const id = z.uuid().safeParse(request.nextUrl.searchParams.get("id"));
  const supabase = await createClient();
  let query = supabase.from("machines").select("name, serial, qr_token").eq("org_id", m.orgId).neq("status", "retired").order("name");
  if (id.success) query = query.eq("id", id.data);
  const { data, error } = await query;
  if (error) return new Response(error.message, { status: 500 });

  const t = await getTranslations("qr.labels");
  const pdf = await labelSheet(
    data.map((r) => ({ name: r.name, serial: r.serial, token: r.qr_token })),
    await appOrigin(),
    { hint: t("hint"), orgName: m.orgName },
  );
  const file = id.success && data[0] ? `etiqueta-${data[0].name}` : "etiquetas-qr";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Disposition": `inline; filename="${file.replace(/[^\w.-]+/g, "-")}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

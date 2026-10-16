import type { NextRequest } from "next/server";
import { z } from "zod";
import { type MachineView, REASON_CODES, type ReportError, type ReportResponse, type ReportResult } from "@/lib/qr/types";
import { createAdminClient } from "@/lib/supabase/admin";

// The QR reporter's only way into the database. There is no signed-in user: the machine's
// token and the staff PIN authorize each report, checked (and rate limited) inside
// public.qr_report. Writes go through those functions with the service role, never the client.

const PHOTO_BUCKET = "downtime-photos";
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const ReportForm = z.object({
  id: z.uuid(),
  kind: z.enum(["down", "up"]),
  at: z.iso.datetime({ offset: true }),
  pin: z.string().regex(/^\d{4,6}$/),
  reason: z.enum(REASON_CODES).optional(),
  notes: z.string().max(1000).optional(),
});

const STATUS: Record<ReportError, number> = {
  not_found: 404,
  bad_pin: 401,
  invalid: 422,
  retired: 409,
  too_old: 422,
  rate_limited: 429,
  server: 503,
  network: 503,
};

const noStore = { "Cache-Control": "no-store" };
const fail = (error: ReportError) => Response.json({ ok: false, error } satisfies ReportResponse, { status: STATUS[error], headers: noStore });

/** The client's address, for rate limiting. On Vercel x-forwarded-for is set by the platform. */
const clientIp = (request: NextRequest) =>
  request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";

async function machineView(db: ReturnType<typeof createAdminClient>, token: string): Promise<MachineView | null> {
  const { data, error } = await db.rpc("qr_machine", { p_token: token });
  if (error) throw error;
  return data as MachineView | null;
}

/** Current machine state, for the page to refresh after syncing. */
export async function GET(_request: NextRequest, ctx: RouteContext<"/api/qr/[token]">) {
  const { token } = await ctx.params;
  try {
    const machine = await machineView(createAdminClient(), token);
    if (!machine) return fail("not_found");
    return Response.json(machine, { headers: noStore });
  } catch {
    return fail("server");
  }
}

/**
 * A report (multipart form: id, kind, at, pin, reason?, notes?, photo?). Safe to resend: the
 * device-generated id makes a repeat return the first answer, and a photo that failed to
 * upload is attached on the retry.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/qr/[token]">) {
  const { token } = await ctx.params;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("invalid");
  }
  const fields: Record<string, string> = {};
  for (const [k, v] of form) if (typeof v === "string" && v.trim() !== "") fields[k] = v.trim();
  const parsed = ReportForm.safeParse(fields);
  if (!parsed.success || (parsed.data.kind === "down" && !parsed.data.reason)) return fail("invalid");
  const photo = form.get("photo");
  const hasPhoto = photo instanceof File && photo.size > 0;
  if (hasPhoto && (photo.size > MAX_PHOTO_BYTES || !PHOTO_TYPES[photo.type])) return fail("invalid");

  const { pin, ...report } = parsed.data;
  const db = createAdminClient();
  const { data, error } = await db.rpc("qr_report", { p_token: token, p_pin: pin, p_ip: clientIp(request), p: report });
  if (error) return fail("server");
  const r = data as {
    ok: boolean;
    error?: ReportError;
    result?: ReportResult;
    adjusted?: boolean;
    duplicate?: boolean;
    org_id?: string;
    event_id?: string | null;
    started_at?: string | null;
    ended_at?: string | null;
  };
  if (!r.ok) return fail(r.error ?? "server");

  if (hasPhoto && r.result === "opened" && r.event_id) {
    const path = `${r.org_id}/${r.event_id}/${report.id}.${PHOTO_TYPES[photo.type]}`;
    const upload = await db.storage.from(PHOTO_BUCKET).upload(path, photo, { contentType: photo.type, upsert: true });
    // The event is saved; failing here makes the device retry, which attaches the photo then.
    if (upload.error) return fail("server");
    const attach = await db.rpc("qr_attach_photo", { p_report: report.id, p_path: path });
    if (attach.error) return fail("server");
  }

  let machine: MachineView | null = null;
  try {
    machine = await machineView(db, token);
  } catch {
    // The report went through; the page refreshes the machine later.
  }
  return Response.json(
    {
      ok: true,
      result: r.result!,
      adjusted: !!r.adjusted,
      duplicate: !!r.duplicate,
      startedAt: r.started_at ?? null,
      endedAt: r.ended_at ?? null,
      machine,
    } satisfies ReportResponse,
    { headers: noStore },
  );
}

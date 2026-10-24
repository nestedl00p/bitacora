import type { NextRequest } from "next/server";
import { z } from "zod";
import { checkReadingPhoto } from "@/lib/qr/photo-check";
import {
  type MachineView,
  READING_KINDS,
  REASON_CODES,
  type ReportError,
  type ReportResponse,
  type ReportResult,
} from "@/lib/qr/types";
import { createAdminClient } from "@/lib/supabase/admin";

// The QR reporter's only way into the database. There is no signed-in user: the machine's
// token and the staff PIN authorize each report, checked (and rate limited) inside
// public.qr_report. Writes go through those functions with the service role, never the client.

const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const ReportForm = z.object({
  id: z.uuid(),
  kind: z.enum(["down", "up", "reading", "fuel"]),
  at: z.iso.datetime({ offset: true }),
  pin: z.string().regex(/^\d{4,6}$/),
  reason: z.enum(REASON_CODES).optional(),
  notes: z.string().max(1000).optional(),
  reading_kind: z.enum(READING_KINDS).optional(),
  hour_meter: z.coerce.number().nonnegative().max(999_999_999.9).optional(),
  liters: z.coerce.number().positive().max(99_999).optional(),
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
 * A report (multipart form: id, kind, at, pin, reason?, notes?, reading_kind?, hour_meter?, liters?, photo?).
 * Safe to resend: the device-generated id makes a repeat return the first answer, and a photo
 * that failed to upload is attached on the retry.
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
  if (!parsed.success) return fail("invalid");
  if (parsed.data.kind === "down" && !parsed.data.reason) return fail("invalid");
  if (parsed.data.kind === "reading" && (parsed.data.reading_kind === undefined || parsed.data.hour_meter === undefined)) {
    return fail("invalid");
  }
  if (parsed.data.kind === "fuel" && parsed.data.liters === undefined) return fail("invalid");
  const photo = form.get("photo");
  const hasPhoto = photo instanceof File && photo.size > 0;
  if (hasPhoto && (photo.size > MAX_PHOTO_BYTES || !PHOTO_TYPES[photo.type])) return fail("invalid");
  const needsPhoto = parsed.data.kind === "reading" && (parsed.data.reading_kind === "shift_start" || parsed.data.reading_kind === "shift_end");
  if (needsPhoto && !hasPhoto) return fail("invalid");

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
    reading_id?: string | null;
    started_at?: string | null;
    ended_at?: string | null;
    hour_meter?: number | null;
    flags?: string[] | null;
    photo_check?: boolean;
  };
  if (!r.ok) return fail(r.error ?? "server");

  if (hasPhoto && r.org_id) {
    if (r.result === "opened" && r.event_id) {
      const path = `${r.org_id}/${r.event_id}/${report.id}.${PHOTO_TYPES[photo.type]}`;
      const upload = await db.storage.from("downtime-photos").upload(path, photo, { contentType: photo.type, upsert: true });
      if (upload.error) return fail("server");
      const attach = await db.rpc("qr_attach_photo", { p_report: report.id, p_path: path });
      if (attach.error) return fail("server");
    } else if (r.result === "recorded" && r.reading_id) {
      const path = `${r.org_id}/${r.reading_id}/${report.id}.${PHOTO_TYPES[photo.type]}`;
      const upload = await db.storage.from("usage-photos").upload(path, photo, { contentType: photo.type, upsert: true });
      if (upload.error) return fail("server");
      const attach = await db.rpc("qr_attach_photo", { p_report: report.id, p_path: path });
      if (attach.error) return fail("server");
      if (r.photo_check && report.hour_meter !== undefined) {
        try {
          await checkReadingPhoto(db, r.org_id, report.id, report.hour_meter, photo);
        } catch {
          // The reading is saved; an unverified photo is not a failed report.
        }
      }
    }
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
      hourMeter: r.hour_meter ?? null,
      flags: r.flags ?? [],
      machine,
    } satisfies ReportResponse,
    { headers: noStore },
  );
}

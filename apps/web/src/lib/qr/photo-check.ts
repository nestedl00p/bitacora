import "server-only";
import { readDashboardPhoto, verifyReading } from "@bitacora/photo-reader";
import Anthropic from "@anthropic-ai/sdk";
import { meterPhotoCheck } from "@/lib/agents/usage";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Runs the dashboard photo check after a reading is saved. Failures leave the reading
 * unverified; they never replace the typed value or fail the report.
 */
export async function checkReadingPhoto(db: Admin, orgId: string, reportId: string, typedHours: number, photo: File): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY || !TYPES.has(photo.type)) return;
  const data = Buffer.from(await photo.arrayBuffer()).toString("base64");
  const result = await readDashboardPhoto(new Anthropic(), {
    data,
    mediaType: photo.type as "image/jpeg" | "image/png" | "image/webp",
  });
  await meterPhotoCheck(db, orgId, result);
  const reading =
    result.status === "ok"
      ? result.reading
      : { hourMeter: null, confidence: "low" as const, warningLights: [], fuelLevelPct: null, notes: "" };
  const verification = result.status === "ok" ? verifyReading(typedHours, result.reading) : "unverified";
  await db.rpc("qr_photo_check", {
    p_report: reportId,
    p_check: { ...reading, verification, model: result.model },
  });
}

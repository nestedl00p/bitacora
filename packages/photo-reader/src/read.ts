import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { type PhotoReading, PhotoReadingSchema } from "./schema";

export const DEFAULT_MODEL = "claude-haiku-5-5";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Photo {
  /** Base64 without the data: prefix. */
  data: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
}

export interface ReadOptions {
  model?: string;
  effort?: Effort;
}

export type ReadResult =
  | { status: "ok"; reading: PhotoReading; model: string; usage: Anthropic.Usage }
  | { status: "refused" | "unparsed"; reading: null; model: string; usage: Anthropic.Usage };

// Kept byte-stable so it can be cached once photo volume justifies it.
const SYSTEM = `You read photos of heavy-machinery dashboards (excavators, backhoes, loaders, rollers, compactors) taken by operators at the start and end of a workday.

Your main job is the hour meter (horómetro): the counter of total engine hours. Find it by its hourglass or clock icon, an "h" or "HRS" unit, or its position as a mechanical rolling counter. Do not confuse it with RPM, the clock, a trip counter, fuel, temperature or a service countdown. On mechanical counters the last drum, often a different color, is tenths of an hour. On LCDs a decimal point or smaller last digit means tenths.

Rules:
- Read only what the photo shows. Never guess digits that are hidden by glare, blur or the frame; set hourMeter to null instead.
- confidence is "high" only when every digit is clearly legible and you are sure it is the hour meter.
- warningLights lists only lights that are clearly lit, as short Spanish names. Empty when none.
- fuelLevelPct only when a fuel gauge is visible; otherwise null.
- notes: one short sentence in Spanish for the owner, e.g. "Reflejo sobre el último dígito." Empty string when there is nothing to say.`;

/** Reads the hour meter (and warning lights, fuel) from one dashboard photo. */
export async function readDashboardPhoto(client: Anthropic, photo: Photo, options: ReadOptions = {}): Promise<ReadResult> {
  const model = options.model ?? DEFAULT_MODEL;
  const response = await client.messages.parse({
    model,
    max_tokens: 8000,
    system: SYSTEM,
    output_config: { format: zodOutputFormat(PhotoReadingSchema), effort: options.effort ?? "medium" },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: photo.mediaType, data: photo.data } },
          { type: "text", text: "Read this dashboard photo." },
        ],
      },
    ],
  });

  const base = { model: response.model, usage: response.usage };
  if (response.stop_reason === "refusal") return { status: "refused", reading: null, ...base };
  if (!response.parsed_output) return { status: "unparsed", reading: null, ...base };
  return { status: "ok", reading: response.parsed_output, ...base };
}

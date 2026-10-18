import { z } from "zod";

/** What the model reports from one dashboard photo. */
export const PhotoReadingSchema = z.object({
  /** Hour-meter value in hours, with tenths when the meter shows them; null when it can't be read. */
  hourMeter: z.number().nullable(),
  confidence: z.enum(["high", "medium", "low"]),
  /** Short Spanish names of lit warning lights, e.g. "temperatura del motor". */
  warningLights: z.array(z.string()),
  /** Fuel gauge as a percentage, when there is one; null otherwise. */
  fuelLevelPct: z.number().nullable(),
  /** One short sentence in Spanish for the owner: glare, blur, meter not in frame, etc. */
  notes: z.string(),
});

export type PhotoReading = z.infer<typeof PhotoReadingSchema>;

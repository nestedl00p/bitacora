import { z } from "zod";

/** What a tester is telling us: something broke, something could be better, or anything else. */
export const FEEDBACK_KINDS = ["bug", "idea", "other"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** New until the team reads it, then seen, then done once it's fixed or answered. */
export const FEEDBACK_STATUSES = ["new", "seen", "done"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const asFeedbackKind = (v: string): FeedbackKind => (FEEDBACK_KINDS as readonly string[]).includes(v) ? (v as FeedbackKind) : "other";
export const asFeedbackStatus = (v: string): FeedbackStatus => (FEEDBACK_STATUSES as readonly string[]).includes(v) ? (v as FeedbackStatus) : "new";

/** Longer values (a user agent, mostly) are cut to fit instead of refusing the feedback. */
const clipped = (max: number) =>
  z
    .string()
    .optional()
    .transform((v) => v?.slice(0, max));

/** The feedback form, after blank fields are dropped (formValues). */
export const FeedbackInput = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  message: z.string().min(1).max(4000),
  screen: clipped(120),
  app_version: clipped(40),
  device: clipped(300),
});

/**
 * The link the phone app opens: /comentarios with the app's version, the screen the tester was on
 * and the phone, all optional. The form sends them along with what the tester writes.
 */
export function feedbackLink(context: { version?: string; screen?: string; device?: string } = {}): string {
  const q = new URLSearchParams();
  if (context.version) q.set("version", context.version);
  if (context.screen) q.set("pantalla", context.screen);
  if (context.device) q.set("dispositivo", context.device);
  const query = q.toString();
  return query ? `/comentarios?${query}` : "/comentarios";
}

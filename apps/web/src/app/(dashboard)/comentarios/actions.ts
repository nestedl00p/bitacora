"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { FeedbackInput } from "@/lib/feedback";
import { requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** Saves what a tester wrote about the phone app, under their name and their org. */
export async function sendFeedback(_: ActionState, form: FormData): Promise<ActionState> {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  const parsed = FeedbackInput.safeParse(formValues(form));
  if (!parsed.success) return failure("feedback.invalid");
  const supabase = await createClient();
  const { error } = await supabase.from("app_feedback").insert({ org_id: m.orgId, user_id: user.id, ...parsed.data });
  if (error) return dbFailure(error);
  revalidatePath("/comentarios");
  return { ok: true };
}

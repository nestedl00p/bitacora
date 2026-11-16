"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { isAdmin } from "@/lib/admin";
import { FEEDBACK_STATUSES } from "@/lib/feedback";
import { requireUser } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";

const Answer = z.object({ status: z.enum(FEEDBACK_STATUSES), reply: z.string().max(2000).optional() });

/** The platform team sets a feedback's status and, optionally, the answer its sender sees. */
export async function answerFeedback(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!isAdmin(user.email)) return failure("errors.forbidden");
  const parsed = Answer.safeParse(formValues(form));
  if (!parsed.success) return failure("errors.invalid");
  const db = createAdminClient();
  const reply = parsed.data.reply ?? null;
  const { data: before, error: readError } = await db.from("app_feedback").select("reply").eq("id", id).single();
  if (readError) return dbFailure(readError);
  const { error } = await db
    .from("app_feedback")
    .update({ status: parsed.data.status, reply, ...(reply !== before.reply ? { replied_at: reply ? new Date().toISOString() : null } : {}) })
    .eq("id", id);
  if (error) return dbFailure(error);
  revalidatePath("/admin/comentarios");
  return { ok: true };
}

"use server";

import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export interface FormState {
  error?: string;
}

/** The password for someone who came in from an invitation or a reset link (already signed in). */
export async function setPassword(_: FormState, form: FormData): Promise<FormState> {
  const t = await getTranslations("auth");
  const password = z.string().min(8).safeParse(form.get("password"));
  if (!password.success) return { error: t("passwordTooShort") };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: password.data });
  if (error) return { error: t("setPasswordFailed", { message: error.message }) };
  redirect("/");
}

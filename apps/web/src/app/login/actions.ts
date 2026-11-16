"use server";

import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

export interface FormState {
  error?: string;
}

const Credentials = z.object({
  email: z.email(),
  password: z.string().min(8),
});

export async function signIn(_: FormState, form: FormData): Promise<FormState> {
  const t = await getTranslations("auth");
  const parsed = Credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: t("invalidCredentials") };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: t("invalidCredentials") };
  redirect(safeNext(form.get("next")?.toString()) ?? "/");
}

export async function signUp(_: FormState, form: FormData): Promise<FormState> {
  const t = await getTranslations("auth");
  const parsed = Credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: t("passwordTooShort") };
  const supabase = await createClient();
  const { error } = await supabase.auth.signUp(parsed.data);
  if (error) return { error: t("signUpFailed", { message: error.message }) };
  redirect("/onboarding");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

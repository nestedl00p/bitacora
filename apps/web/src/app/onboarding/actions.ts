"use server";

import { PolicySchema, PRESETS } from "@bitacora/billing";
import { getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ORG_COOKIE, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export interface FormState {
  error?: string;
}

const Input = z.object({
  orgName: z.string().trim().min(1).max(120),
  displayName: z.string().trim().max(80).optional(),
});

const DEFAULT_PRESET = "mejor_tarifa";

/** Creates the org with the caller as owner and the four preset policies, atomically. */
export async function createOrg(_: FormState, form: FormData): Promise<FormState> {
  await requireUser();
  const t = await getTranslations("onboarding");
  const parsed = Input.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: t("failed", { message: parsed.error.issues[0]?.message ?? "" }) };

  const supabase = await createClient();
  const { data: orgId, error } = await supabase.rpc("create_org", {
    p_name: parsed.data.orgName,
    p_display_name: parsed.data.displayName,
    p_policies: PRESETS.map((preset) => ({
      name: preset.name_es,
      preset_id: preset.id,
      config: PolicySchema.parse(preset.policy),
      is_default: preset.id === DEFAULT_PRESET,
    })),
  });
  if (error || !orgId) return { error: t("failed", { message: error?.message ?? "" }) };

  (await cookies()).set(ORG_COOKIE, orgId, { path: "/", sameSite: "lax", httpOnly: true });
  redirect("/flota");
}

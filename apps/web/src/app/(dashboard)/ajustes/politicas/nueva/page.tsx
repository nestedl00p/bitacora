import { type Policy, PolicySchema, presetPolicy } from "@bitacora/billing";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Notice, PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { todayLocal } from "@/lib/time";
import { PolicyAssistant } from "../policy-assistant";
import { PolicyEditor } from "../policy-editor";

export const metadata: Metadata = { title: "Nueva política" };

export default async function NewPolicyPage({ searchParams }: { searchParams: Promise<{ propuesta?: string }> }) {
  const m = await requireMembership();
  const { propuesta } = await searchParams;
  const t = await getTranslations("policies");
  const ts = await getTranslations("settings");
  const ta = await getTranslations("agents.policy");
  const supabase = await createClient();
  const [{ data: holidays }, { data: org }, { data: draft }] = await Promise.all([
    supabase.from("holidays").select("date").eq("org_id", m.orgId),
    supabase.from("orgs").select("agents_enabled, plans(agents)").eq("id", m.orgId).single(),
    propuesta && /^[0-9a-f-]{36}$/.test(propuesta)
      ? supabase.from("agent_drafts").select("id, payload").eq("id", propuesta).eq("org_id", m.orgId).eq("kind", "policy").eq("status", "pending").maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  // The assistant's proposal, re-validated: it's opened, never saved, until the owner saves it.
  const payload = draft?.payload as { config?: unknown; explanation?: string; assumptions?: string[] } | undefined;
  const proposed = payload?.config ? PolicySchema.safeParse(payload.config) : null;
  const initial: Policy = proposed?.success ? proposed.data : { ...presetPolicy("mejor_tarifa"), name: "" };
  const assistant = m.role === "owner" && !!org?.agents_enabled.includes("policy_setup") && !!org.plans?.agents.includes("policy_setup");

  return (
    <>
      <PageTitle back={{ href: "/ajustes", label: ts("title") }}>{t("new")}</PageTitle>
      <div className="space-y-4">
        {proposed?.success ? (
          <Notice tone="info">
            <p>{ta("loaded")}</p>
            {payload?.explanation && <p className="mt-1 font-normal">{payload.explanation}</p>}
            {!!payload?.assumptions?.length && (
              <>
                <p className="mt-2">{ta("assumptions")}:</p>
                <ul className="list-disc pl-5 font-normal">
                  {payload.assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </>
            )}
          </Notice>
        ) : (
          assistant && <PolicyAssistant />
        )}
        <PolicyEditor
          key={draft?.id ?? "new"}
          policyId={null}
          proposalId={proposed?.success ? draft!.id : null}
          initial={initial}
          nextVersion={1}
          timezone={m.timezone}
          today={todayLocal(m.timezone)}
          holidays={holidays?.map((h) => h.date) ?? []}
          readOnly={m.role !== "owner"}
        />
      </div>
    </>
  );
}

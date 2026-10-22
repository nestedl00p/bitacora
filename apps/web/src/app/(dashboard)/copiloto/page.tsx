import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { Notice, PageTitle, TextArea } from "@/components/ui";
import { aiConfigured } from "@/lib/agents/host";
import { requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { askCopilot, newConversation } from "./actions";

export const metadata: Metadata = { title: "Preguntar" };

type Block = { type: string; text?: string };
type Message = { role: "user" | "assistant"; content: string | Block[] };

/** The question as the owner typed it: the line after "Pregunta:" in the message the agent got. */
const question = (text: string) => text.match(/Pregunta: ([\s\S]*)$/)?.[1]?.trim() ?? text;

function turns(messages: Message[]): { who: "user" | "assistant"; text: string }[] {
  const out: { who: "user" | "assistant"; text: string }[] = [];
  for (const m of messages) {
    const blocks: Block[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    const text = blocks
      .filter((b) => b.type === "text" && b.text?.trim())
      .map((b) => b.text!.trim())
      .join("\n");
    if (text) out.push({ who: m.role, text: m.role === "user" ? question(text) : text });
  }
  return out;
}

export default async function CopilotPage() {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  const t = await getTranslations("agents.copilot");
  const ta = await getTranslations("agents");
  const supabase = await createClient();
  const [{ data: org }, { data: session }] = await Promise.all([
    supabase.from("orgs").select("agents_enabled, plans(agents)").eq("id", m.orgId).single(),
    supabase
      .from("agent_sessions")
      .select("messages")
      .eq("org_id", m.orgId)
      .eq("agent", "owner_copilot")
      .eq("subject", `user:${user.id}`)
      .eq("status", "active")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const enabled = !!org?.agents_enabled.includes("owner_copilot") && !!org.plans?.agents.includes("owner_copilot");
  const conversation = session ? turns(session.messages as unknown as Message[]) : [];

  return (
    <>
      <PageTitle action={conversation.length > 0 && <ActionButton action={newConversation} label={t("new")} />}>{t("title")}</PageTitle>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t("intro")}</p>
        {!aiConfigured() && <Notice tone="warn">{ta("noKey")}</Notice>}
        {m.role !== "owner" || !enabled ? (
          <Notice tone="info">{t("unavailable")}</Notice>
        ) : (
          <>
            {conversation.length > 0 && (
              <ol className="space-y-2" aria-live="polite">
                {conversation.map((c, i) => (
                  <li
                    key={i}
                    className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm ${c.who === "user" ? "ml-auto bg-accent-soft font-medium" : "border border-border bg-surface shadow-card"}`}
                  >
                    <span className="sr-only">{c.who === "user" ? t("you") : t("assistant")}: </span>
                    {c.text}
                  </li>
                ))}
              </ol>
            )}
            <ActionButton action={askCopilot} label={t("ask")} pendingLabel={t("asking")} variant="primary" small={false}>
              <TextArea label={t("title")} name="question" placeholder={t("placeholder")} maxLength={1000} required rows={3} />
            </ActionButton>
          </>
        )}
      </div>
    </>
  );
}

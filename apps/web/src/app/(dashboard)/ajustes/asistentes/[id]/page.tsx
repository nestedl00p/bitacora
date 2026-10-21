import { formatUsd } from "@bitacora/agents";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Badge, Card, PageTitle, SectionTitle } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Conversación" };

type Block = { type: string; text?: string; name?: string; input?: unknown; content?: unknown; is_error?: boolean };
type Message = { role: "user" | "assistant"; content: string | Block[] };

/** What a person reads in a transcript: the words, and which tools the agent used. Tool results stay out. */
function lines(messages: Message[]): { who: "user" | "assistant" | "tool"; text: string }[] {
  const out: { who: "user" | "assistant" | "tool"; text: string }[] = [];
  for (const m of messages) {
    const blocks: Block[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    for (const b of blocks) {
      if (b.type === "text" && b.text?.trim()) out.push({ who: m.role, text: b.text.trim() });
      else if (b.type === "tool_use") out.push({ who: "tool", text: `${b.name} ${JSON.stringify(b.input)}` });
    }
  }
  return out;
}

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("agents");
  const supabase = await createClient();
  // Owners only: RLS returns nothing to staff.
  const [{ data: s }, { data: drafts }] = await Promise.all([
    supabase.from("agent_sessions").select("*").eq("id", id).eq("org_id", m.orgId).maybeSingle(),
    supabase.from("agent_drafts").select("id, kind, status, summary").eq("session_id", id).order("created_at"),
  ]);
  if (!s) notFound();

  return (
    <>
      <PageTitle back={{ href: "/ajustes/asistentes", label: t("title") }}>{t(`names.${s.agent}`)}</PageTitle>
      <div className="space-y-4">
        <Card className="space-y-1 text-sm">
          <p className="font-semibold">{s.subject.startsWith("+") ? formatPhone(s.subject) : t(`channel.${s.channel}`)}</p>
          <p className="text-muted">
            {t(`channel.${s.channel}`)} · {formatDateTime(s.created_at, m.timezone)} – {formatDateTime(s.updated_at, m.timezone)}
          </p>
          <p className="text-muted">
            {(s.input_tokens + s.output_tokens).toLocaleString("en-US")} tokens · {formatUsd(s.cost_microusd)} · <Badge>{t(`status.${s.status}`)}</Badge>
          </p>
          {s.last_error && <p className="text-bad">{s.last_error}</p>}
        </Card>

        {!!drafts?.length && (
          <section>
            <SectionTitle>{t("drafts")}</SectionTitle>
            <ul className="space-y-2">
              {drafts.map((d) => (
                <li key={d.id} className="flex items-start justify-between gap-2 rounded-xl border border-border bg-surface p-3 text-sm">
                  <span>
                    <span className="font-semibold">{t(`kinds.${d.kind}`)}:</span> {d.summary}
                  </span>
                  <Badge tone={d.status === "applied" ? "good" : d.status === "pending" ? "warn" : "neutral"}>{t(`draftStatus.${d.status}`)}</Badge>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <SectionTitle>{t("session")}</SectionTitle>
          {s.summary && <p className="mb-2 text-sm text-muted">{s.summary}</p>}
          <ol className="space-y-2">
            {lines(s.messages as unknown as Message[]).map((l, i) =>
              l.who === "tool" ? (
                <li key={i} className="px-1 font-mono text-xs text-muted">
                  {l.text.length > 160 ? `${l.text.slice(0, 159)}…` : l.text}
                </li>
              ) : (
                <li
                  key={i}
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm ${l.who === "user" ? "bg-neutral-soft" : "ml-auto bg-accent-soft"}`}
                >
                  {l.text}
                </li>
              ),
            )}
          </ol>
        </section>
      </div>
    </>
  );
}

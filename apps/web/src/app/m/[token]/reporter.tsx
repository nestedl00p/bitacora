"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Button, ErrorText, TextArea } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { deviceStore } from "@/lib/qr/idb";
import { shrinkPhoto } from "@/lib/qr/photo";
import { type FlushResult, flush, newId, type QueuedReport, type ReportStore, retried, sendReport } from "@/lib/qr/queue";
import { isFinalError, type MachineView, REASON_CODES, type ReasonCode, type ReportKind, type ReportResponse } from "@/lib/qr/types";

const RETRY_EVERY_MS = 30_000;
const MAX_AGE_MS = 7 * 24 * 3_600_000;

type Notice = { tone: "good" | "warn" | "bad"; text: string };

/** "YYYY-MM-DDTHH:mm" in the device's time zone, for <input type="datetime-local">. */
function localInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export function Reporter({ token, initial, renderedAt }: { token: string; initial: MachineView; renderedAt: number }) {
  const t = useTranslations("qr");
  const tr = useTranslations("downtime.reasons");
  const [machine, setMachine] = useState(initial);
  const [fetchedAt, setFetchedAt] = useState(renderedAt);
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedReport[]>([]);
  const [durable, setDurable] = useState(true);
  const [step, setStep] = useState<ReportKind | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const store = useRef<ReportStore | null>(null);
  const running = useRef<Promise<FlushResult> | null>(null);

  const fmt = useCallback((iso: string) => formatDateTime(iso, machine.timezone), [machine.timezone]);

  const resultText = useCallback(
    (r: Extract<ReportResponse, { ok: true }>) => {
      const text = r.result === "already_open" && r.startedAt ? t("results.already_open", { date: fmt(r.startedAt) }) : t(`results.${r.result}`);
      return r.adjusted ? `${text} ${t("adjusted")}` : text;
    },
    [t, fmt],
  );

  /** Sends whatever is queued, one pass at a time. */
  const sync = useCallback(
    async (force = false): Promise<FlushResult | null> => {
      if (!store.current) return null;
      while (running.current) await running.current.catch(() => null);
      const run = flush(store.current, (r) => sendReport(r), { force });
      running.current = run;
      try {
        const res = await run;
        setQueue(res.pending);
        const here = res.delivered.filter((d) => d.report.token === token && d.response.machine).at(-1);
        if (here) {
          setMachine(here.response.machine!);
          setFetchedAt(Date.now());
        }
        if (res.failed.some((f) => f.error === "network")) setOnline(false);
        else if (res.delivered.length > 0) setOnline(true);
        return res;
      } finally {
        if (running.current === run) running.current = null;
      }
    },
    [token],
  );

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/qr/${encodeURIComponent(token)}`, { cache: "no-store" });
      if (!res.ok) return;
      setMachine((await res.json()) as MachineView);
      setFetchedAt(Date.now());
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }, [token]);

  useEffect(() => {
    let alive = true;
    deviceStore().then(async (d) => {
      if (!alive) return;
      store.current = d.store;
      setDurable(d.durable);
      setQueue(await d.store.all());
      await sync();
      await refresh();
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register(process.env.NODE_ENV === "development" ? "/sw.js?dev" : "/sw.js", { scope: "/m/" })
        .then(() => navigator.serviceWorker.ready)
        .then((reg) =>
          reg.active?.postMessage({
            type: "cache",
            page: location.href,
            assets: performance.getEntriesByType("resource").map((e) => e.name),
          }),
        )
        .catch(() => {});
    }

    const wake = () => {
      setOnline(navigator.onLine);
      // Back online: send now, whatever the backoff timers say.
      if (navigator.onLine) void sync(true).then(refresh);
    };
    const visible = () => document.visibilityState === "visible" && wake();
    window.addEventListener("online", wake);
    window.addEventListener("offline", wake);
    document.addEventListener("visibilitychange", visible);
    const timer = setInterval(() => void sync(), RETRY_EVERY_MS);
    return () => {
      alive = false;
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", wake);
      document.removeEventListener("visibilitychange", visible);
      clearInterval(timer);
    };
  }, [sync, refresh]);

  /** Queues a new report, then tries to send it. Returns an error to show in the form, if any. */
  async function submit(fields: Omit<QueuedReport, "id" | "token" | "machineName" | "createdAt" | "attempts">): Promise<string | null> {
    if (!store.current) return t("errors.server");
    const report: QueuedReport = { ...fields, id: newId(), token, machineName: machine.name, createdAt: Date.now(), attempts: 0 };
    await store.current.put(report);
    const res = await sync(true);
    const sent = res?.delivered.find((d) => d.report.id === report.id);
    if (sent) {
      setNotice({ tone: sent.response.result === "opened" || sent.response.result === "closed" ? "good" : "warn", text: resultText(sent.response) });
      setStep(null);
      return null;
    }
    const failed = res?.failed.find((f) => f.id === report.id);
    if (failed?.error && isFinalError(failed.error)) {
      // Typed just now: fix it in the form instead of leaving it in the queue.
      await store.current.remove(report.id);
      setQueue(await store.current.all());
      return t(`errors.${failed.error}`);
    }
    setNotice({ tone: "warn", text: durable ? t("queued") : t("notDurable") });
    setStep(null);
    return null;
  }

  function start(kind: ReportKind) {
    setNotice(null);
    setStep(kind);
  }

  async function fix(report: QueuedReport, pin: string) {
    if (!store.current) return;
    await store.current.put(retried(report, { pin }));
    await sync(true);
  }

  async function discard(report: QueuedReport) {
    if (!store.current || !window.confirm(t("confirmDiscard"))) return;
    await store.current.remove(report.id);
    setQueue(await store.current.all());
  }

  const mine = queue.filter((r) => r.token === token);
  const latest = mine.at(-1);
  const isDown = latest ? latest.kind === "down" : machine.status === "down";
  const retiredMachine = machine.status === "retired";

  return (
    <main className="mx-auto min-h-dvh max-w-md space-y-4 px-4 py-5">
      <header className="space-y-1">
        <p className="text-sm text-muted">{machine.org}</p>
        <h1 className="text-2xl font-bold">{machine.name}</h1>
        <p className="text-sm text-muted">{[machine.category, machine.serial].filter(Boolean).join(" · ")}</p>
        <p className="text-sm">{machine.customer ? t("withCustomer", { customer: machine.customer }) : t("inYard")}</p>
        {!online && <p className="text-sm text-amber-700 dark:text-amber-400">{t("offline", { time: fmt(new Date(fetchedAt).toISOString()) })}</p>}
      </header>

      <StatusBanner machine={machine} latest={latest} isDown={isDown} fmt={fmt} />

      {notice && (
        <div
          role="status"
          className={`space-y-2 rounded-xl p-4 ${
            notice.tone === "good"
              ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
              : notice.tone === "warn"
                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                : "bg-red-500/15 text-red-800 dark:text-red-300"
          }`}
        >
          <p>{notice.text}</p>
          <button className="text-sm font-medium underline" onClick={() => setNotice(null)}>
            {t("done")}
          </button>
        </div>
      )}

      {retiredMachine ? (
        <p className="rounded-xl bg-stone-500/10 p-4">{t("retired")}</p>
      ) : step === null ? (
        <div className="grid gap-3">
          <BigButton tone="down" emphasized={!isDown} onClick={() => start("down")}>
            {t("down")}
          </BigButton>
          <BigButton tone="up" emphasized={isDown} onClick={() => start("up")}>
            {t("up")}
          </BigButton>
        </div>
      ) : (
        <ReportForm kind={step} onCancel={() => setStep(null)} onSubmit={submit} reasonLabel={(c) => tr(c)} />
      )}

      {queue.length > 0 && <PendingList queue={queue} fmt={fmt} onRetry={() => void sync(true)} onFix={fix} onDiscard={discard} />}
    </main>
  );
}

function StatusBanner({
  machine,
  latest,
  isDown,
  fmt,
}: {
  machine: MachineView;
  latest: QueuedReport | undefined;
  isDown: boolean;
  fmt: (iso: string) => string;
}) {
  const t = useTranslations("qr");
  const tr = useTranslations("downtime.reasons");
  const tf = useTranslations("fleet.status");
  let detail: string | null = null;
  if (latest) detail = t("pendingStatus");
  else if (machine.open_event)
    detail = t("downSince", {
      date: fmt(machine.open_event.started_at),
      reason: tr.has(machine.open_event.reason_code) ? tr(machine.open_event.reason_code) : machine.open_event.reason_code,
    });
  const label = latest ? t(`kinds.${latest.kind}`) : tf(machine.status);
  return (
    <div className={`rounded-xl border p-4 ${isDown ? "border-red-500/40 bg-red-500/10" : "border-border bg-surface"}`}>
      <p className="text-lg font-semibold">{label}</p>
      {detail && <p className="text-sm">{detail}</p>}
    </div>
  );
}

function BigButton({ tone, emphasized, onClick, children }: { tone: "down" | "up"; emphasized: boolean; onClick: () => void; children: string }) {
  const colors =
    tone === "down"
      ? emphasized
        ? "bg-red-600 text-white"
        : "border-2 border-red-600/50 text-red-700 dark:text-red-400"
      : emphasized
        ? "bg-emerald-600 text-white"
        : "border-2 border-emerald-600/50 text-emerald-700 dark:text-emerald-400";
  return (
    <button type="button" onClick={onClick} className={`min-h-24 rounded-2xl px-4 text-xl font-bold ${colors}`}>
      {children}
    </button>
  );
}

function ReportForm({
  kind,
  onCancel,
  onSubmit,
  reasonLabel,
}: {
  kind: ReportKind;
  onCancel: () => void;
  onSubmit: (fields: Omit<QueuedReport, "id" | "token" | "machineName" | "createdAt" | "attempts">) => Promise<string | null>;
  reasonLabel: (code: ReasonCode) => string;
}) {
  const t = useTranslations("qr");
  const [earlier, setEarlier] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [now] = useState(() => Date.now());

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const reason = form.get("reason") as ReasonCode | null;
    const pin = String(form.get("pin") ?? "").trim();
    const when = earlier ? new Date(String(form.get("when") ?? "")).getTime() : Date.now();
    if (kind === "down" && !reason) return setError(t("pickReason"));
    if (Number.isNaN(when) || when > Date.now() + 60_000 || when < Date.now() - MAX_AGE_MS) return setError(t("badTime"));
    if (!/^\d{4,6}$/.test(pin)) return setError(t("badPinFormat"));

    setPending(true);
    setError(null);
    let photo: Blob | undefined;
    const file = form.get("photo");
    if (kind === "down" && file instanceof File && file.size > 0) {
      const shrunk = await shrinkPhoto(file);
      if (!shrunk) {
        setPending(false);
        return setError(t("photoFailed"));
      }
      photo = shrunk;
    }
    const notes = String(form.get("notes") ?? "").trim();
    const message = await onSubmit({
      kind,
      at: new Date(when).toISOString(),
      pin,
      ...(kind === "down" ? { reason: reason!, notes: notes || undefined, photo } : {}),
    });
    setPending(false);
    setError(message);
  }

  return (
    <form onSubmit={handle} className="space-y-4 rounded-xl border border-border bg-surface p-4">
      <h2 className="text-lg font-semibold">{kind === "down" ? t("downTitle") : t("upTitle")}</h2>

      {kind === "down" && (
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="sr-only">{t("downTitle")}</legend>
          {REASON_CODES.map((code) => (
            <label
              key={code}
              className="flex min-h-16 cursor-pointer items-center justify-center rounded-xl border border-border p-3 text-center font-medium has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/40"
            >
              <input type="radio" name="reason" value={code} className="sr-only" />
              {reasonLabel(code)}
            </label>
          ))}
        </fieldset>
      )}

      <fieldset className="space-y-2">
        <legend className="text-sm text-muted">{t("when")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={earlier === v}
              onClick={() => setEarlier(v)}
              className={`rounded-lg border px-3 py-2.5 font-medium ${earlier === v ? "border-accent bg-accent/10" : "border-border"}`}
            >
              {v ? t("earlier") : t("now")}
            </button>
          ))}
        </div>
        {earlier && (
          <label className="block space-y-1">
            <span className="text-sm text-muted">{kind === "down" ? t("whenDown") : t("whenUp")}</span>
            <input
              type="datetime-local"
              name="when"
              required
              max={localInput(now)}
              min={localInput(now - MAX_AGE_MS)}
              defaultValue={localInput(now - 3_600_000)}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2.5"
            />
          </label>
        )}
      </fieldset>

      {kind === "down" && (
        <>
          <TextArea label={t("note")} name="notes" maxLength={1000} placeholder={t("notePlaceholder")} />
          <label className="block space-y-1">
            <span className="text-sm text-muted">{t("photo")}</span>
            <input type="file" name="photo" accept="image/*" capture="environment" className="block w-full text-sm" />
          </label>
        </>
      )}

      <label className="block space-y-1">
        <span className="text-sm text-muted">{t("pin")}</span>
        <input
          type="password"
          name="pin"
          inputMode="numeric"
          autoComplete="off"
          pattern="\d{4,6}"
          maxLength={6}
          required
          className="w-full rounded-lg border border-border bg-surface px-3 py-3 text-center text-2xl tracking-[0.5em]"
        />
        <span className="block text-xs text-muted">{t("pinHint")}</span>
      </label>

      <ErrorText>{error}</ErrorText>
      <div className="grid gap-2">
        <button
          type="submit"
          disabled={pending}
          className={`w-full rounded-lg px-4 py-3.5 text-lg font-semibold text-white disabled:opacity-60 ${kind === "down" ? "bg-red-600" : "bg-emerald-600"}`}
        >
          {pending ? t("sending") : kind === "down" ? t("sendDown") : t("sendUp")}
        </button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function PendingList({
  queue,
  fmt,
  onRetry,
  onFix,
  onDiscard,
}: {
  queue: QueuedReport[];
  fmt: (iso: string) => string;
  onRetry: () => void;
  onFix: (r: QueuedReport, pin: string) => Promise<void>;
  onDiscard: (r: QueuedReport) => Promise<void>;
}) {
  const t = useTranslations("qr");
  return (
    <section className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">{t("pending", { count: queue.length })}</h2>
        <button type="button" onClick={onRetry} className="text-sm font-medium text-accent underline">
          {t("retry")}
        </button>
      </div>
      <ul className="divide-y divide-border">
        {queue.map((r) => (
          <li key={r.id} className="space-y-2 py-2 text-sm">
            <p>{t("pendingItem", { kind: t(`kinds.${r.kind}`), machine: r.machineName, time: fmt(r.at) })}</p>
            {r.error && <p className={isFinalError(r.error) ? "text-red-700 dark:text-red-400" : "text-muted"}>{t(`errors.${r.error}`)}</p>}
            {r.error && isFinalError(r.error) && <FixRow report={r} onFix={onFix} onDiscard={onDiscard} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function FixRow({ report, onFix, onDiscard }: { report: QueuedReport; onFix: (r: QueuedReport, pin: string) => Promise<void>; onDiscard: (r: QueuedReport) => Promise<void> }) {
  const t = useTranslations("qr");
  const [pin, setPin] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      {report.error === "bad_pin" && (
        <>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            aria-label={t("pin")}
            className="w-28 rounded-lg border border-border bg-surface px-3 py-1.5 text-center tracking-widest"
          />
          <Button type="button" small disabled={!/^\d{4,6}$/.test(pin)} onClick={() => void onFix(report, pin)}>
            {t("fixPin")}
          </Button>
        </>
      )}
      <Button type="button" small variant="danger" onClick={() => void onDiscard(report)}>
        {t("discard")}
      </Button>
    </div>
  );
}

"use client";

import { suggestShiftKind, submitWarnings } from "@bitacora/maintenance";
import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Button, ErrorText, TextArea } from "@/components/ui";
import { formatDateTime, formatHours } from "@/lib/format";
import { asFuelUnit, type FuelUnit, toLiters } from "@/lib/fuel";
import { deviceStore } from "@/lib/qr/idb";
import { shrinkPhoto } from "@/lib/qr/photo";
import { type FlushResult, flush, newId, type QueuedReport, type ReportStore, retried, sendReport } from "@/lib/qr/queue";
import { isFinalError, type MachineView, type ReadingKind, REASON_CODES, type ReasonCode, type ReportKind, type ReportResponse } from "@/lib/qr/types";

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
      const text =
        r.result === "already_open" && r.startedAt
          ? t("results.already_open", { date: fmt(r.startedAt) })
          : r.result === "recorded" && r.hourMeter !== null
            ? t("results.recorded", { hours: formatHours(r.hourMeter) })
            : t(`results.${r.result}`);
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
      setNotice({
        tone: ["opened", "closed", "recorded", "fueled"].includes(sent.response.result) ? "good" : "warn",
        text: resultText(sent.response),
      });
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
  const latest = mine.filter((r) => r.kind === "down" || r.kind === "up").at(-1);
  const isDown = latest ? latest.kind === "down" : machine.status === "down";
  const retiredMachine = machine.status === "retired";
  const lastReading = machine.last_reading;
  const lastQueued = mine.filter((r) => r.kind === "reading").at(-1);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: machine.timezone }).format(new Date(fetchedAt));
  const lastTodayKind: ReadingKind | null = lastQueued?.readingKind
    ? lastQueued.readingKind
    : lastReading && new Intl.DateTimeFormat("en-CA", { timeZone: machine.timezone }).format(new Date(lastReading.read_at)) === today
      ? lastReading.kind
      : null;
  const suggested = suggestShiftKind(lastTodayKind);
  const lastHours = lastQueued?.hourMeter ?? (lastReading ? Number(lastReading.hour_meter) : null);

  return (
    <main className="mx-auto min-h-dvh max-w-md space-y-4 px-4 pb-8 pt-5">
      <header className="space-y-1">
        <p className="text-sm font-semibold uppercase tracking-wider text-muted">{machine.org}</p>
        <h1 className="text-3xl font-bold tracking-tight">{machine.name}</h1>
        <p className="text-sm text-muted">{[machine.category, machine.serial].filter(Boolean).join(" · ")}</p>
        <p className="text-sm font-medium">{machine.customer ? t("withCustomer", { customer: machine.customer }) : t("inYard")}</p>
        {!online && (
          <p className="inline-flex items-center gap-2 rounded-lg bg-warn-soft px-2.5 py-1 text-sm font-semibold text-warn">
            <span aria-hidden className="size-2 rounded-full bg-current" />
            {t("offline", { time: fmt(new Date(fetchedAt).toISOString()) })}
          </p>
        )}
      </header>

      <StatusBanner machine={machine} latest={latest} lastHours={lastHours} isDown={isDown} fmt={fmt} />

      {notice && (
        <div
          role="status"
          className={`space-y-2 rounded-2xl border-l-4 p-4 font-medium ${
            notice.tone === "good" ? "border-good bg-good-soft text-good" : notice.tone === "warn" ? "border-warn bg-warn-soft text-warn" : "border-bad bg-bad-soft text-bad"
          }`}
        >
          <p>{notice.text}</p>
          <button className="min-h-10 text-sm font-semibold underline" onClick={() => setNotice(null)}>
            {t("done")}
          </button>
        </div>
      )}

      {retiredMachine ? (
        <p className="rounded-2xl bg-neutral-soft p-4 font-medium">{t("retired")}</p>
      ) : step === null ? (
        <div className="grid gap-3">
          <BigButton tone="read" emphasized onClick={() => start("reading")}>
            {t("reading")}
          </BigButton>
          <BigButton tone="down" emphasized={!isDown} onClick={() => start("down")}>
            {t("down")}
          </BigButton>
          <BigButton tone="up" emphasized={isDown} onClick={() => start("up")}>
            {t("up")}
          </BigButton>
          <BigButton tone="fuel" emphasized={false} onClick={() => start("fuel")}>
            {t("fuel")}
          </BigButton>
        </div>
      ) : step === "reading" ? (
        <ReadingForm suggested={suggested} lastHours={lastHours} onCancel={() => setStep(null)} onSubmit={submit} />
      ) : step === "fuel" ? (
        <FuelForm unit={asFuelUnit(machine.fuel_unit)} lastHours={lastHours} onCancel={() => setStep(null)} onSubmit={submit} />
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
  lastHours,
  isDown,
  fmt,
}: {
  machine: MachineView;
  latest: QueuedReport | undefined;
  lastHours: number | null;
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
    <div className={`flex items-start gap-3 rounded-2xl border-2 p-4 ${isDown ? "border-bad bg-bad-soft" : "border-good bg-good-soft"}`}>
      <span aria-hidden className={`mt-1.5 size-3.5 shrink-0 rounded-full ${isDown ? "bg-bad-strong" : "bg-good-strong"}`} />
      <div className="min-w-0">
        <p className={`text-xl font-bold ${isDown ? "text-bad" : "text-good"}`}>{label}</p>
        {detail && <p className="text-sm font-medium">{detail}</p>}
        {lastHours !== null && <p className="text-sm font-medium">{t("lastHours", { hours: formatHours(lastHours) })}</p>}
      </div>
    </div>
  );
}

function BigButton({
  tone,
  emphasized,
  onClick,
  children,
}: {
  tone: "down" | "up" | "read" | "fuel";
  emphasized: boolean;
  onClick: () => void;
  children: string;
}) {
  const colors =
    tone === "down"
      ? emphasized
        ? "bg-bad-strong text-white shadow-lg shadow-bad-strong/30"
        : "border-[3px] border-bad/60 bg-surface text-bad"
      : tone === "up"
        ? emphasized
          ? "bg-good-strong text-white shadow-lg shadow-good-strong/30"
          : "border-[3px] border-good/60 bg-surface text-good"
        : tone === "fuel"
          ? "min-h-20 border-[3px] border-border-strong/60 bg-surface text-foreground"
          : "bg-accent text-accent-foreground shadow-lg shadow-accent/30";
  return (
    <button type="button" onClick={onClick} className={`min-h-28 rounded-2xl px-4 text-2xl font-bold active:scale-[0.98] ${colors}`}>
      {children}
    </button>
  );
}

function ReadingForm({
  suggested,
  lastHours,
  onCancel,
  onSubmit,
}: {
  suggested: "shift_start" | "shift_end";
  lastHours: number | null;
  onCancel: () => void;
  onSubmit: (fields: Omit<QueuedReport, "id" | "token" | "machineName" | "createdAt" | "attempts">) => Promise<string | null>;
}) {
  const t = useTranslations("qr");
  const [kind, setKind] = useState<"shift_start" | "shift_end">(suggested);
  const [hours, setHours] = useState("");
  const [earlier, setEarlier] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [now] = useState(() => Date.now());
  const typed = Number(hours.replace(",", "."));
  // Number("") is 0: no warning until something is typed.
  const warn = hours.trim() !== "" && Number.isFinite(typed) ? submitWarnings(lastHours, typed) : { lower: false, jump: false };

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const pin = String(form.get("pin") ?? "").trim();
    const when = earlier ? new Date(String(form.get("when") ?? "")).getTime() : Date.now();
    if (!Number.isFinite(typed) || typed < 0) return setError(t("badMeter"));
    if (Number.isNaN(when) || when > Date.now() + 60_000 || when < Date.now() - MAX_AGE_MS) return setError(t("badTime"));
    if (!/^\d{4,6}$/.test(pin)) return setError(t("badPinFormat"));

    setPending(true);
    setError(null);
    const file = form.get("photo");
    if (!(file instanceof File) || file.size === 0) {
      setPending(false);
      return setError(t("photoRequired"));
    }
    const photo = await shrinkPhoto(file);
    if (!photo) {
      setPending(false);
      return setError(t("photoFailed"));
    }
    const message = await onSubmit({
      kind: "reading",
      readingKind: kind,
      hourMeter: Math.round(typed * 10) / 10,
      at: new Date(when).toISOString(),
      pin,
      photo,
    });
    setPending(false);
    setError(message);
  }

  return (
    <form onSubmit={handle} className="space-y-4 rounded-2xl border-2 border-accent/40 bg-surface p-4 shadow-card">
      <h2 className="text-xl font-bold">{t("readingTitle")}</h2>
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">{t("readingTitle")}</legend>
        {(["shift_start", "shift_end"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
            className={`min-h-16 rounded-xl border-2 px-3 font-semibold ${kind === k ? "border-accent bg-accent-soft text-accent" : "border-border text-muted"}`}
          >
            {t(`readingKinds.${k}`)}
          </button>
        ))}
      </fieldset>
      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{t("hourMeter")}</span>
        <input
          type="text"
          inputMode="decimal"
          name="hour_meter"
          required
          value={hours}
          onChange={(e) => setHours(e.target.value)}
          placeholder={lastHours !== null ? formatHours(lastHours) : "0.0"}
          className="min-h-14 w-full rounded-xl border border-border-strong/70 bg-surface px-3 py-3 text-center text-3xl font-bold outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
        />
        {lastHours !== null && <span className="block text-xs text-muted">{t("lastHoursHint", { hours: formatHours(lastHours) })}</span>}
      </label>
      {warn.lower && <p className="rounded-xl border-l-4 border-warn bg-warn-soft px-3.5 py-2.5 text-sm font-medium text-warn">{t("warnLower")}</p>}
      {warn.jump && <p className="rounded-xl border-l-4 border-warn bg-warn-soft px-3.5 py-2.5 text-sm font-medium text-warn">{t("warnJump")}</p>}

      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-semibold">{t("when")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={earlier === v}
              onClick={() => setEarlier(v)}
              className={`min-h-12 rounded-xl border-2 px-3 font-semibold ${earlier === v ? "border-accent bg-accent-soft text-accent" : "border-border text-muted"}`}
            >
              {v ? t("earlier") : t("now")}
            </button>
          ))}
        </div>
        {earlier && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{t("whenRead")}</span>
            <input
              type="datetime-local"
              name="when"
              required
              max={localInput(now)}
              min={localInput(now - MAX_AGE_MS)}
              defaultValue={localInput(now - 3_600_000)}
              className="min-h-12 w-full rounded-xl border border-border-strong/70 bg-surface px-3.5 py-2.5 text-base outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
            />
          </label>
        )}
      </fieldset>

      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{t("photoRequiredLabel")}</span>
        <input
          type="file"
          name="photo"
          accept="image/*"
          capture="environment"
          required
          className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-2 file:border-border-strong/60 file:bg-surface file:px-4 file:font-semibold file:text-foreground"
        />
      </label>

      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{t("pin")}</span>
        <input
          type="password"
          name="pin"
          inputMode="numeric"
          autoComplete="off"
          pattern="\d{4,6}"
          maxLength={6}
          required
          className="min-h-14 w-full rounded-xl border border-border-strong/70 bg-surface px-3 py-3 text-center text-3xl font-bold tracking-[0.5em] outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
        />
        <span className="block text-xs text-muted">{t("pinHint")}</span>
      </label>

      <ErrorText>{error}</ErrorText>
      <div className="grid gap-2">
        <button type="submit" disabled={pending} className="min-h-14 w-full rounded-xl bg-accent px-4 text-lg font-bold text-accent-foreground active:scale-[0.98] disabled:opacity-60">
          {pending ? t("sending") : t("sendReading")}
        </button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

/** A fuel fill in the org's unit (sent as liters), and the hour meter for consumption per hour. The office adds the price. */
function FuelForm({
  unit,
  lastHours,
  onCancel,
  onSubmit,
}: {
  unit: FuelUnit;
  lastHours: number | null;
  onCancel: () => void;
  onSubmit: (fields: Omit<QueuedReport, "id" | "token" | "machineName" | "createdAt" | "attempts">) => Promise<string | null>;
}) {
  const t = useTranslations("qr");
  const [earlier, setEarlier] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [now] = useState(() => Date.now());

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const pin = String(form.get("pin") ?? "").trim();
    const amount = Number(String(form.get("amount") ?? "").replace(",", "."));
    const metered = String(form.get("hour_meter") ?? "").trim();
    const hours = metered === "" ? undefined : Number(metered.replace(",", "."));
    const when = earlier ? new Date(String(form.get("when") ?? "")).getTime() : Date.now();
    const liters = toLiters(amount, unit);
    if (!Number.isFinite(liters) || liters <= 0 || liters >= 100_000) return setError(t("badLiters"));
    if (hours !== undefined && (!Number.isFinite(hours) || hours < 0)) return setError(t("badMeter"));
    if (Number.isNaN(when) || when > Date.now() + 60_000 || when < Date.now() - MAX_AGE_MS) return setError(t("badTime"));
    if (!/^\d{4,6}$/.test(pin)) return setError(t("badPinFormat"));

    setPending(true);
    setError(null);
    const message = await onSubmit({
      kind: "fuel",
      liters,
      ...(hours !== undefined ? { hourMeter: Math.round(hours * 10) / 10 } : {}),
      at: new Date(when).toISOString(),
      pin,
    });
    setPending(false);
    setError(message);
  }

  const big =
    "min-h-14 w-full rounded-xl border border-border-strong/70 bg-surface px-3 py-3 text-center text-3xl font-bold outline-none focus:border-accent focus:ring-4 focus:ring-accent/20";
  return (
    <form onSubmit={handle} className="space-y-4 rounded-2xl border-2 border-border-strong/40 bg-surface p-4 shadow-card">
      <h2 className="text-xl font-bold">{t("fuelTitle")}</h2>
      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{t(unit === "gal" ? "gallons" : "liters")}</span>
        <input type="text" inputMode="decimal" name="amount" required placeholder="0" className={big} />
      </label>
      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{t("fuelHourMeter")}</span>
        <input type="text" inputMode="decimal" name="hour_meter" placeholder={lastHours !== null ? formatHours(lastHours) : "0.0"} className={big} />
        <span className="block text-xs text-muted">{t("fuelHourMeterHint")}</span>
      </label>

      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-semibold">{t("when")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={earlier === v}
              onClick={() => setEarlier(v)}
              className={`min-h-12 rounded-xl border-2 px-3 font-semibold ${earlier === v ? "border-accent bg-accent-soft text-accent" : "border-border text-muted"}`}
            >
              {v ? t("earlier") : t("now")}
            </button>
          ))}
        </div>
        {earlier && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{t("whenFueled")}</span>
            <input
              type="datetime-local"
              name="when"
              required
              max={localInput(now)}
              min={localInput(now - MAX_AGE_MS)}
              defaultValue={localInput(now - 3_600_000)}
              className="min-h-12 w-full rounded-xl border border-border-strong/70 bg-surface px-3.5 py-2.5 text-base outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
            />
          </label>
        )}
      </fieldset>

      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{t("pin")}</span>
        <input
          type="password"
          name="pin"
          inputMode="numeric"
          autoComplete="off"
          pattern="\d{4,6}"
          maxLength={6}
          required
          className="min-h-14 w-full rounded-xl border border-border-strong/70 bg-surface px-3 py-3 text-center text-3xl font-bold tracking-[0.5em] outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
        />
        <span className="block text-xs text-muted">{t("pinHint")}</span>
      </label>

      <ErrorText>{error}</ErrorText>
      <div className="grid gap-2">
        <button type="submit" disabled={pending} className="min-h-14 w-full rounded-xl bg-accent px-4 text-lg font-bold text-accent-foreground active:scale-[0.98] disabled:opacity-60">
          {pending ? t("sending") : t("sendFuel")}
        </button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
    </form>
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
    <form onSubmit={handle} className={`space-y-4 rounded-2xl border-2 bg-surface p-4 shadow-card ${kind === "down" ? "border-bad/40" : "border-good/40"}`}>
      <h2 className={`text-xl font-bold ${kind === "down" ? "text-bad" : "text-good"}`}>{kind === "down" ? t("downTitle") : t("upTitle")}</h2>

      {kind === "down" && (
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="sr-only">{t("downTitle")}</legend>
          {REASON_CODES.map((code) => (
            <label
              key={code}
              className="flex min-h-16 cursor-pointer items-center justify-center rounded-xl border-2 border-border p-3 text-center font-semibold has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:checked]:text-accent has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-accent/30"
            >
              <input type="radio" name="reason" value={code} className="sr-only" />
              {reasonLabel(code)}
            </label>
          ))}
        </fieldset>
      )}

      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-semibold">{t("when")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={earlier === v}
              onClick={() => setEarlier(v)}
              className={`min-h-12 rounded-xl border-2 px-3 font-semibold ${earlier === v ? "border-accent bg-accent-soft text-accent" : "border-border text-muted"}`}
            >
              {v ? t("earlier") : t("now")}
            </button>
          ))}
        </div>
        {earlier && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{kind === "down" ? t("whenDown") : t("whenUp")}</span>
            <input
              type="datetime-local"
              name="when"
              required
              max={localInput(now)}
              min={localInput(now - MAX_AGE_MS)}
              defaultValue={localInput(now - 3_600_000)}
              className="min-h-12 w-full rounded-xl border border-border-strong/70 bg-surface px-3.5 py-2.5 text-base outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
            />
          </label>
        )}
      </fieldset>

      {kind === "down" && (
        <>
          <TextArea label={t("note")} name="notes" maxLength={1000} placeholder={t("notePlaceholder")} />
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{t("photo")}</span>
            <input
              type="file"
              name="photo"
              accept="image/*"
              capture="environment"
              className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-2 file:border-border-strong/60 file:bg-surface file:px-4 file:font-semibold file:text-foreground"
            />
          </label>
        </>
      )}

      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{t("pin")}</span>
        <input
          type="password"
          name="pin"
          inputMode="numeric"
          autoComplete="off"
          pattern="\d{4,6}"
          maxLength={6}
          required
          className="min-h-14 w-full rounded-xl border border-border-strong/70 bg-surface px-3 py-3 text-center text-3xl font-bold tracking-[0.5em] outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
        />
        <span className="block text-xs text-muted">{t("pinHint")}</span>
      </label>

      <ErrorText>{error}</ErrorText>
      <div className="grid gap-2">
        <button
          type="submit"
          disabled={pending}
          className={`min-h-14 w-full rounded-xl px-4 text-lg font-bold text-white active:scale-[0.98] disabled:opacity-60 ${kind === "down" ? "bg-bad-strong" : "bg-good-strong"}`}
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
    <section className="space-y-2 rounded-2xl border-l-4 border-warn bg-warn-soft/60 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-warn">{t("pending", { count: queue.length })}</h2>
        <button type="button" onClick={onRetry} className="min-h-10 text-sm font-semibold text-accent underline">
          {t("retry")}
        </button>
      </div>
      <ul className="divide-y divide-border">
        {queue.map((r) => (
          <li key={r.id} className="space-y-2 py-2 text-sm">
            <p>{t("pendingItem", { kind: t(`kinds.${r.kind}`), machine: r.machineName, time: fmt(r.at) })}</p>
            {r.error && <p className={isFinalError(r.error) ? "font-medium text-bad" : "text-muted"}>{t(`errors.${r.error}`)}</p>}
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
            className="min-h-11 w-28 rounded-xl border border-border-strong/70 bg-surface px-3 text-center font-semibold tracking-widest outline-none focus:border-accent focus:ring-4 focus:ring-accent/20"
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

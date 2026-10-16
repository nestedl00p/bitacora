// Wire format between the QR page, its offline queue and /api/qr/[token].

/** Reason codes the field reporter offers; billing policies credit or not by these codes. */
export const REASON_CODES = ["repair", "parts", "customer_damage", "weather", "other"] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export type ReportKind = "down" | "up";

/** What public.qr_machine returns: what the QR page shows. */
export interface MachineView {
  name: string;
  serial: string | null;
  category: string | null;
  status: "available" | "rented" | "down" | "retired";
  org: string;
  timezone: string;
  customer: string | null;
  open_event: { started_at: string; reason_code: string } | null;
}

/**
 * opened / closed: applied. already_open / not_open: the machine was already in that state.
 * stale: something newer is already recorded for the machine, so the report changed nothing.
 */
export type ReportResult = "opened" | "closed" | "already_open" | "not_open" | "stale";

/** Errors that need the person to do something; retrying the same report won't help. */
export const FINAL_ERRORS = ["not_found", "bad_pin", "invalid", "retired", "too_old"] as const;
export type FinalError = (typeof FINAL_ERRORS)[number];
/** Errors worth retrying later, unchanged. */
export type RetryError = "rate_limited" | "server" | "network";
export type ReportError = FinalError | RetryError;

export type ReportResponse =
  | {
      ok: true;
      result: ReportResult;
      /** The server moved the reported time (the device clock was ahead). */
      adjusted: boolean;
      duplicate: boolean;
      startedAt: string | null;
      endedAt: string | null;
      machine: MachineView | null;
    }
  | { ok: false; error: ReportError };

export const isFinalError = (e: ReportError): e is FinalError => (FINAL_ERRORS as readonly string[]).includes(e);

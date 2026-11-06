// The core of each server action the field roles use: validate, write, return. The web's server
// actions wrap these, and the phone app's API route will call them through ACTIONS. Other actions
// move here in the phase whose screens need them (docs/mobile-plan.md).

import { type ActionResult, type Db, type Member, type Role, fail } from "./core";
import { saveExpense } from "./expenses";
import { saveFuel, updateFuel } from "./fuel-logs";
import { closeDowntime, openDowntime, updateDowntime } from "./downtime";
import { resolveFinding, saveService, updateMaintenance } from "./maintenance";
import { addCrossRef, addOrderLine, cancelOrder, createOrder, receiveOrder, removeCrossRef, removeOrderLine, savePart, updateOrder } from "./parts";
import { saveReading, updateReading } from "./readings";

export * from "./core";
export * from "./downtime";
export * from "./expenses";
export * from "./fuel-logs";
export * from "./maintenance";
export * from "./parts";
export * from "./readings";

/**
 * Whether an action can be queued on a phone without signal (offline-plan.md):
 * "offline" always goes through; "may_reject" depends on data someone else may change first.
 */
export type OfflineClass = "offline" | "may_reject";

export interface ActionDef {
  run: (db: Db, m: Member, input: unknown) => Promise<ActionResult>;
  roles: readonly Role[];
  offline: OfflineClass;
}

const EVERYONE = ["owner", "staff", "mechanic", "operator"] as const;
const NOT_OPERATOR = ["owner", "staff", "mechanic"] as const;

export const ACTIONS = {
  saveReading: { run: saveReading, roles: EVERYONE, offline: "offline" },
  updateReading: { run: updateReading, roles: EVERYONE, offline: "offline" },
  saveFuel: { run: saveFuel, roles: EVERYONE, offline: "offline" },
  updateFuel: { run: updateFuel, roles: EVERYONE, offline: "offline" },
  openDowntime: { run: openDowntime, roles: EVERYONE, offline: "may_reject" },
  closeDowntime: { run: closeDowntime, roles: EVERYONE, offline: "may_reject" },
  updateDowntime: { run: updateDowntime, roles: EVERYONE, offline: "may_reject" },
  updateMaintenance: { run: updateMaintenance, roles: NOT_OPERATOR, offline: "offline" },
  resolveFinding: { run: resolveFinding, roles: NOT_OPERATOR, offline: "offline" },
  // Offline without parts from stock; with them, stock is checked when it arrives.
  saveService: { run: saveService, roles: NOT_OPERATOR, offline: "may_reject" },
  createOrder: { run: createOrder, roles: NOT_OPERATOR, offline: "offline" },
  updateOrder: { run: updateOrder, roles: NOT_OPERATOR, offline: "offline" },
  addOrderLine: { run: addOrderLine, roles: NOT_OPERATOR, offline: "offline" },
  removeOrderLine: { run: removeOrderLine, roles: NOT_OPERATOR, offline: "offline" },
  cancelOrder: { run: cancelOrder, roles: NOT_OPERATOR, offline: "offline" },
  receiveOrder: { run: receiveOrder, roles: NOT_OPERATOR, offline: "may_reject" },
  addCrossRef: { run: addCrossRef, roles: NOT_OPERATOR, offline: "offline" },
  removeCrossRef: { run: removeCrossRef, roles: NOT_OPERATOR, offline: "offline" },
  savePart: { run: savePart, roles: NOT_OPERATOR, offline: "may_reject" },
  saveExpense: { run: saveExpense, roles: NOT_OPERATOR, offline: "offline" },
} as const satisfies Record<string, ActionDef>;

export type ActionName = keyof typeof ACTIONS;

type ResultOf<N extends ActionName> = Awaited<ReturnType<(typeof ACTIONS)[N]["run"]>>;

/** Whether a role may call an action. RLS doesn't tell operators from other members. */
export const allowed = (name: ActionName, role: Role): boolean => (ACTIONS[name].roles as readonly Role[]).includes(role);

/**
 * Runs an action as the member, after checking their role may call it. Every caller (the web's
 * server actions, the phone app's API route) goes through here, so ACTIONS is what decides.
 */
export async function run<N extends ActionName>(name: N, db: Db, m: Member, input: unknown): Promise<ResultOf<N>> {
  if (!allowed(name, m.role)) return fail("errors.forbidden") as ResultOf<N>;
  const action = ACTIONS[name].run as (db: Db, m: Member, input: unknown) => Promise<ResultOf<N>>;
  return action(db, m, input);
}

// The parts a service changes, from the parts lists of its level and of every level it includes.

import { covers } from "./due";

export interface LevelPart {
  scheduleId: string;
  partId: string;
  quantity: number;
}

/**
 * The parts of the service at `scheduleId`: its own list plus the lists of the smaller levels it
 * includes (the 1000 h service is also the 500 h and the 250 h). A part listed on several levels
 * counts once, at its largest quantity: it's the same change, written down on each level.
 */
export function serviceParts(
  scheduleId: string,
  schedules: readonly { id: string; intervalHours: number }[],
  lists: readonly LevelPart[],
): { partId: string; quantity: number }[] {
  const level = schedules.find((s) => s.id === scheduleId);
  if (!level) return [];
  const included = new Set(schedules.filter((s) => covers(level.intervalHours, s.intervalHours)).map((s) => s.id));
  const out = new Map<string, number>();
  for (const l of lists) {
    if (included.has(l.scheduleId)) out.set(l.partId, Math.max(out.get(l.partId) ?? 0, l.quantity));
  }
  return [...out].map(([partId, quantity]) => ({ partId, quantity }));
}

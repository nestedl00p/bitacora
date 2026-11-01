"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { INSPECTION_ITEMS, INSPECTION_RATINGS, INSPECTION_SYSTEMS, MACHINE_CONDITIONS, isFinding, type InspectionRating } from "@bitacora/maintenance";
import { Button } from "./ui";

const RATING_STYLE: Record<InspectionRating, string> = {
  good: "border-good bg-good-soft text-good",
  attention: "border-warn bg-warn-soft text-warn",
  failed: "border-bad bg-bad-soft text-bad",
  na: "border-muted bg-neutral-soft text-muted",
};

/**
 * The inspection report's checklist and the machine's final condition, as form fields:
 * `insp_<item>` (a rating, or nothing when the item wasn't checked), `inspNote_<item>` for a
 * finding, and `condition`.
 */
export function InspectionFields() {
  const t = useTranslations("maintenance.inspection");
  const [ratings, setRatings] = useState<Record<string, InspectionRating>>({});
  const [condition, setCondition] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  // React resets the form after a successful save; start the next report from a blank checklist.
  useEffect(() => {
    const form = ref.current?.closest("form");
    const clear = () => {
      setRatings({});
      setCondition("");
    };
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, []);
  const rated = Object.keys(ratings).length;
  const findings = Object.values(ratings).filter(isFinding).length;

  return (
    <div ref={ref} className="space-y-3">
      <details open className="group rounded-xl border border-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 [&::-webkit-details-marker]:hidden">
          <span className="text-sm font-semibold">{t("title")}</span>
          <span className="text-xs text-muted">
            {t("summary", { rated, total: INSPECTION_ITEMS.length })}
            {findings > 0 && ` · ${t("findingsCount", { count: findings })}`}
          </span>
        </summary>
        <div className="space-y-4 border-t border-border px-3 pb-3 pt-2">
          <p className="text-xs text-muted">{t("hint")}</p>
          {INSPECTION_SYSTEMS.map((system) => (
            <fieldset key={system.key} className="space-y-2">
              <legend className="text-xs font-bold uppercase tracking-wider text-muted">{t(`systems.${system.key}`)}</legend>
              {system.items.map((item) => {
                const rating = ratings[item];
                return (
                  <div key={item} className="space-y-1.5">
                    <div className="grid items-center gap-1.5 sm:grid-cols-[1fr_auto] sm:gap-3">
                      <span id={`insp-${item}`} className="text-sm">
                        {t(`items.${item}`)}
                      </span>
                      <div role="radiogroup" aria-labelledby={`insp-${item}`} className="grid grid-cols-4 gap-1 sm:w-64">
                        {INSPECTION_RATINGS.map((r) => (
                          <label
                            key={r}
                            title={t(`ratingNames.${r}`)}
                            className={`flex min-h-10 cursor-pointer items-center justify-center rounded-lg border-2 px-1 text-xs font-semibold ${
                              rating === r ? RATING_STYLE[r] : "border-border text-muted"
                            }`}
                          >
                            <input
                              type="radio"
                              name={`insp_${item}`}
                              value={r}
                              checked={rating === r}
                              onChange={() => setRatings({ ...ratings, [item]: r })}
                              className="sr-only"
                            />
                            {t(`ratings.${r}`)}
                          </label>
                        ))}
                      </div>
                    </div>
                    {rating && isFinding(rating) && (
                      <input
                        name={`inspNote_${item}`}
                        required
                        maxLength={1000}
                        aria-label={`${t(`items.${item}`)}: ${t("note")}`}
                        placeholder={t("notePlaceholder")}
                        className="min-h-11 w-full rounded-xl border-2 border-border bg-surface px-3 text-sm"
                      />
                    )}
                  </div>
                );
              })}
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              small
              variant="secondary"
              disabled={rated === INSPECTION_ITEMS.length}
              onClick={() => setRatings(Object.fromEntries(INSPECTION_ITEMS.map((i) => [i, ratings[i] ?? "good"])))}
            >
              {t("restGood")}
            </Button>
            {rated > 0 && (
              <Button type="button" small variant="secondary" onClick={() => setRatings({})}>
                {t("clear")}
              </Button>
            )}
          </div>
        </div>
      </details>

      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 text-sm font-semibold">{t("condition")}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {MACHINE_CONDITIONS.map((c) => (
            <label
              key={c}
              className={`flex min-h-11 cursor-pointer flex-col justify-center rounded-xl border-2 px-3 py-2 ${
                condition === c ? "border-accent bg-accent-soft text-accent" : "border-border"
              }`}
            >
              <input type="radio" name="condition" value={c} required checked={condition === c} onChange={() => setCondition(c)} className="sr-only" />
              <span className="text-sm font-semibold">{t(`conditions.${c}`)}</span>
              <span className="text-xs text-muted">{t(`conditionHints.${c}`)}</span>
            </label>
          ))}
        </div>
        <p className="text-xs text-muted">{t("conditionHint")}</p>
      </fieldset>
    </div>
  );
}

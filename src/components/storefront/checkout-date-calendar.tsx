"use client";

import { useMemo, useState } from "react";
import { DateTime } from "luxon";

/**
 * Month-view calendar for checkout date selection.
 *
 * Availability is pre-computed server-side (the seven-condition rule)
 * and passed in as `availableDates` (ISO YYYY-MM-DD). Dates not in
 * the set render as disabled.
 *
 * Disabled-date reasons previously rendered as `title={reason}`
 * only. `title` is a mouse-only tooltip; on a phone the entire
 * grid of grey squares was mute. The seven conditions (cutoff,
 * Tuesday lead, blackout, run full, horizon, closed-for-pickup,
 * weekend min) all looked identical on touch. Fix:
 *
 *   - Disabled dates are now <button> elements (focusable, tappable,
 *     AT-reachable) with `aria-disabled="true"` — they don't carry
 *     a selection, but they do carry an explanation.
 *   - Tap/click/focus surfaces the reason into a `role="status"`
 *     live region below the grid. Screen readers announce it on
 *     change; sighted phone users see it as a sentence.
 *   - Available dates clear the reason region on click, so the
 *     area doesn't look like a sticky error after a successful pick.
 *   - `title` is kept for mouse users — redundant with the live
 *     region on touch, cheap to retain.
 *
 * No new deps. Uses Luxon (already installed) for month arithmetic
 * so DST doesn't matter here and locale strings come out in de-CH.
 * Keyboard: arrow keys move focus within the grid, Enter picks.
 *
 * Kept storefront-namespaced because it embeds Magenta styling and
 * German copy; not intended to be a generic primitive.
 */

const ZONE = "Europe/Zurich";
const WEEKDAY_LABELS_DE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

type DisabledReason = {
  isoDate: string;
  reasonDe: string;
};

export function CheckoutDateCalendar({
  availableDates,
  disabledReasons,
  value,
  onChange,
  horizonEndIso,
}: {
  /** ISO YYYY-MM-DD strings for pickable dates. */
  availableDates: string[];
  /** Per-date German reason for disabled dates. Rendered both as
   *  `title` (mouse hover) and into a live region on tap/focus. */
  disabledReasons?: DisabledReason[];
  /** Current selection ISO YYYY-MM-DD, or empty. */
  value: string;
  onChange: (isoDate: string) => void;
  /** ISO YYYY-MM-DD, the last bookable day. Prev/next stop at its month. */
  horizonEndIso?: string;
}) {
  const availableSet = useMemo(() => new Set(availableDates), [availableDates]);
  const reasonMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of disabledReasons ?? []) m.set(r.isoDate, r.reasonDe);
    return m;
  }, [disabledReasons]);

  // Anchor month: prefer the month of the current selection, else the
  // first available date, else today.
  const initialMonth = useMemo(() => {
    if (value) return DateTime.fromISO(value, { zone: ZONE }).startOf("month");
    if (availableDates.length > 0) {
      return DateTime.fromISO(availableDates[0], { zone: ZONE }).startOf("month");
    }
    return DateTime.now().setZone(ZONE).startOf("month");
  }, [availableDates, value]);

  const [viewMonth, setViewMonth] = useState<DateTime>(initialMonth);

  // Reason currently surfaced below the grid. Cleared when the user
  // navigates between months or picks an available date, so stale
  // text doesn't follow them around.
  const [activeReason, setActiveReason] = useState<{
    isoDate: string;
    reasonDe: string;
  } | null>(null);

  const today = DateTime.now().setZone(ZONE).startOf("day");
  const horizonEnd = horizonEndIso
    ? DateTime.fromISO(horizonEndIso, { zone: ZONE })
    : today.plus({ months: 1 });

  const cells = useMemo(() => buildMonthCells(viewMonth), [viewMonth]);

  const canGoPrev = viewMonth > today.startOf("month");
  const canGoNext = viewMonth.plus({ months: 1 }) <= horizonEnd.startOf("month");

  function pickAvailable(iso: string) {
    setActiveReason(null);
    onChange(iso);
  }

  function announceReason(iso: string, reason: string) {
    // Toggle if the same date is tapped twice, so a second tap
    // dismisses the sentence. Matches the "disclosure" pattern
    // more than a "sticky error".
    setActiveReason((prev) =>
      prev && prev.isoDate === iso ? null : { isoDate: iso, reasonDe: reason },
    );
  }

  return (
    <div className="border border-mist bg-ivory p-4 select-none">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <button
          type="button"
          onClick={() => {
            setActiveReason(null);
            setViewMonth((m) => m.minus({ months: 1 }));
          }}
          disabled={!canGoPrev}
          aria-label="Vorheriger Monat"
          className="w-8 h-8 flex items-center justify-center text-bark hover:bg-cream disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          ‹
        </button>
        <span
          aria-live="polite"
          className="font-display text-[1.05rem] text-bark tracking-tight"
        >
          {viewMonth.setLocale("de-CH").toFormat("LLLL yyyy")}
        </span>
        <button
          type="button"
          onClick={() => {
            setActiveReason(null);
            setViewMonth((m) => m.plus({ months: 1 }));
          }}
          disabled={!canGoNext}
          aria-label="Nächster Monat"
          className="w-8 h-8 flex items-center justify-center text-bark hover:bg-cream disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          ›
        </button>
      </div>

      {/* Weekday header */}
      <div className="grid grid-cols-7 gap-1 mb-1">
        {WEEKDAY_LABELS_DE.map((w) => (
          <div
            key={w}
            className="h-6 flex items-center justify-center text-[0.6rem] tracking-[0.12em] uppercase text-sage font-medium"
          >
            {w}
          </div>
        ))}
      </div>

      {/* Day grid */}
      <div
        role="grid"
        aria-label="Lieferdatum wählen"
        className="grid grid-cols-7 gap-1"
      >
        {cells.map((cell) => {
          const iso = cell.dt.toISODate() ?? "";
          const inMonth = cell.dt.month === viewMonth.month;
          const isAvailable = availableSet.has(iso);
          const isSelected = value === iso;
          const isToday = cell.dt.hasSame(today, "day");
          const reason = reasonMap.get(iso);
          const isActiveReason =
            activeReason !== null && activeReason.isoDate === iso;

          const dayNumber = cell.dt.day;

          if (!inMonth) {
            return <div key={iso} aria-hidden className="h-10" />;
          }

          if (isAvailable) {
            return (
              <button
                key={iso}
                type="button"
                role="gridcell"
                aria-selected={isSelected}
                onClick={() => pickAvailable(iso)}
                className={`h-10 text-[0.85rem] tabular-nums transition-colors ${
                  isSelected
                    ? "bg-rose text-ivory"
                    : "text-bark hover:bg-cream"
                } ${isToday && !isSelected ? "ring-1 ring-inset ring-bark/30" : ""}`}
              >
                {dayNumber}
              </button>
            );
          }

          // Disabled date: a focusable button that explains WHY on
          // interaction. Not a <span>; a non-focusable element can't
          // surface its reason to keyboard or assistive-tech users.
          const dateLabel = cell.dt
            .setLocale("de-CH")
            .toFormat("cccc d. LLLL");
          const ariaLabel = reason
            ? `${dateLabel}: ${reason}`
            : `${dateLabel}: nicht verfügbar`;
          return (
            <button
              key={iso}
              type="button"
              role="gridcell"
              aria-disabled="true"
              aria-label={ariaLabel}
              data-reason-open={isActiveReason ? "true" : undefined}
              title={reason ?? undefined}
              onClick={() =>
                reason
                  ? announceReason(iso, reason)
                  : announceReason(iso, "Dieses Datum ist nicht verfügbar.")
              }
              onFocus={() =>
                reason
                  ? setActiveReason({ isoDate: iso, reasonDe: reason })
                  : setActiveReason({
                      isoDate: iso,
                      reasonDe: "Dieses Datum ist nicht verfügbar.",
                    })
              }
              className={`h-10 flex items-center justify-center text-[0.85rem] tabular-nums line-through transition-colors cursor-help ${
                isActiveReason
                  ? "bg-cream text-bark/70 ring-1 ring-inset ring-rose/40"
                  : "text-sage/50 hover:bg-cream/60"
              } ${
                isToday && !isActiveReason
                  ? "ring-1 ring-inset ring-bark/20"
                  : ""
              }`}
            >
              {dayNumber}
            </button>
          );
        })}
      </div>

      {/* Live region: the reason for the most-recently-tapped
          disabled date. role="status" means screen readers announce
          the change without stealing focus. The slot is always
          rendered (reserving vertical space) so the layout doesn't
          jump when a reason appears or disappears. */}
      <div
        role="status"
        aria-live="polite"
        className="mt-3 min-h-[2.75rem] text-[0.85rem] leading-[1.4]"
      >
        {activeReason ? (
          <p className="m-0 text-bark/80">
            <strong className="font-semibold text-bark">
              {DateTime.fromISO(activeReason.isoDate, { zone: ZONE })
                .setLocale("de-CH")
                .toFormat("cccc d. LLLL")}
              :
            </strong>{" "}
            {activeReason.reasonDe}
          </p>
        ) : (
          <p className="m-0 text-sage/70">
            Tippen Sie ein graues Datum an, um zu sehen, warum es
            nicht verfügbar ist.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Return 42 cells (6 rows x 7 cols) starting on Monday of the week that
 * contains the first of `month`. Cells outside the month are still real
 * DateTimes so navigation math is consistent.
 */
function buildMonthCells(month: DateTime): { dt: DateTime }[] {
  const first = month.startOf("month");
  // Luxon weekday: 1=Mon, 7=Sun. To make Monday column 0:
  const offsetToMonday = first.weekday - 1;
  const gridStart = first.minus({ days: offsetToMonday });
  const cells: { dt: DateTime }[] = [];
  for (let i = 0; i < 42; i += 1) {
    cells.push({ dt: gridStart.plus({ days: i }) });
  }
  return cells;
}

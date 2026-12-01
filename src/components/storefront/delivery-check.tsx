"use client";

import { useEffect, useState, useTransition } from "react";
import { submitPlzAction } from "@/lib/checkout/actions";
import { formatChf } from "@/lib/money";

// Pre-checkout "liefern wir zu Ihnen?" check. Mounted on the home
// page (big band under the hero) and the PDP (compact tile near the
// buy box). Informs only — never gates browsing, never redirects.
//
// Three outcomes, driven by the server action shared with
// /kasse/lieferung (so the zone-lookup lives in one place):
//
//   single  → confirm Ortschaft + fee + min-order
//   picker  → say "we deliver" and show fee range; DO NOT silently
//             pick one. Visitor completes the pick at checkout.
//   none    → say we don't deliver + offer pickup + phone number.
//
// On mount the component fetches /api/plz so a returning visitor
// sees the previous outcome pre-filled; that endpoint re-resolves
// the zone row every time so admin edits propagate.

type ApiState =
  | { kind: "empty" }
  | {
      kind: "single";
      plz: string;
      ortschaft: string;
      zoneNameDe: string;
      feeGross: string;
      minOrderGross: string;
    }
  | {
      kind: "picker";
      plz: string;
      options: Array<{
        ortschaft: string;
        zoneNameDe: string;
        feeGross: string;
        minOrderGross: string;
      }>;
    };

type LocalState =
  | { phase: "idle" }
  | { phase: "loading" }
  | {
      phase: "single";
      plz: string;
      ortschaft: string;
      zoneNameDe: string;
      feeGross: string;
      minOrderGross: string;
    }
  | {
      phase: "picker";
      plz: string;
      options: Array<{
        ortschaft: string;
        zoneNameDe: string;
        feeGross: string;
        minOrderGross: string;
      }>;
    }
  | { phase: "none"; plz: string }
  | { phase: "error"; message: string };

export function DeliveryCheck({
  variant = "home",
}: {
  variant?: "home" | "pdp";
}) {
  const [state, setState] = useState<LocalState>({ phase: "idle" });
  const [plzInput, setPlzInput] = useState("");
  const [pending, startTransition] = useTransition();

  // Hydrate from the cookie on mount. Pages that render this
  // component are ISR-cached; we deliberately keep this read on
  // the client so the parent shell can stay cached.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/plz", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { kind: "empty" }))
      .then((data: ApiState) => {
        if (cancelled) return;
        if (data.kind === "single") {
          setState({
            phase: "single",
            plz: data.plz,
            ortschaft: data.ortschaft,
            zoneNameDe: data.zoneNameDe,
            feeGross: data.feeGross,
            minOrderGross: data.minOrderGross,
          });
          setPlzInput(data.plz);
        } else if (data.kind === "picker") {
          setState({
            phase: "picker",
            plz: data.plz,
            options: data.options,
          });
          setPlzInput(data.plz);
        }
      })
      .catch(() => {
        // Silent — a failed hydration isn't worth surfacing; the
        // form is still usable, just not pre-filled.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (plzInput.length !== 4) return;
    startTransition(async () => {
      try {
        setState({ phase: "loading" });
        const result = await submitPlzAction(plzInput);
        if (result.kind === "single") {
          setState({
            phase: "single",
            plz: plzInput,
            ortschaft: result.ortschaft,
            zoneNameDe: result.zoneNameDe,
            feeGross: result.feeGross,
            minOrderGross: result.minOrderGross,
          });
        } else if (result.kind === "picker") {
          setState({
            phase: "picker",
            plz: plzInput,
            options: result.options,
          });
        } else {
          setState({ phase: "none", plz: plzInput });
        }
      } catch (err) {
        setState({
          phase: "error",
          message: err instanceof Error ? err.message : "Unbekannter Fehler",
        });
      }
    });
  }

  function reset() {
    setPlzInput("");
    setState({ phase: "idle" });
  }

  const isResolved =
    state.phase === "single" ||
    state.phase === "picker" ||
    state.phase === "none";

  return (
    <div
      className={
        variant === "home"
          ? "w-full max-w-xl mx-auto"
          : "w-full"
      }
    >
      <div
        className={
          variant === "home"
            ? "bg-cream border border-mist p-6 lg:p-7 flex flex-col gap-4"
            : "bg-cream p-5 flex flex-col gap-3"
        }
      >
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex flex-col gap-1">
            <p
              className={
                variant === "home"
                  ? "m-0 text-[12px] tracking-[0.14em] uppercase text-rose font-semibold"
                  : "m-0 text-[11px] tracking-[0.14em] uppercase text-rose font-semibold"
              }
            >
              Liefern wir zu Ihnen?
            </p>
            {variant === "home" && (
              <p className="m-0 text-[13px] text-sage leading-[1.5]">
                27 Postleitzahlen im Aargau. Zwei Touren täglich.
              </p>
            )}
          </div>
          {isResolved && (
            <button
              type="button"
              onClick={reset}
              className="text-[13px] text-sage hover:text-rose underline underline-offset-2 transition-colors"
            >
              Ändern
            </button>
          )}
        </div>

        {!isResolved && (
          <form onSubmit={submit} className="flex flex-wrap gap-2">
            <label htmlFor={`dc-plz-${variant}`} className="sr-only">
              Postleitzahl
            </label>
            <input
              id={`dc-plz-${variant}`}
              type="text"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              value={plzInput}
              onChange={(e) =>
                setPlzInput(e.target.value.replace(/\D/g, "").slice(0, 4))
              }
              placeholder="PLZ eingeben"
              aria-label="Postleitzahl"
              className="flex-1 min-w-0 h-12 px-4 border border-oak bg-ivory text-bark text-[16px] focus:outline-none focus:border-rose focus:ring-2 focus:ring-rose/15 tabular-nums"
            />
            <button
              type="submit"
              disabled={pending || plzInput.length !== 4}
              className="h-12 px-5 bg-bark text-ivory text-[14px] font-semibold tracking-[0.02em] hover:brightness-125 transition-[filter] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {pending ? "Prüfen…" : "Prüfen"}
            </button>
          </form>
        )}

        {state.phase === "single" && (
          <OutcomeSingle
            plz={state.plz}
            ortschaft={state.ortschaft}
            zoneNameDe={state.zoneNameDe}
            feeGross={state.feeGross}
            minOrderGross={state.minOrderGross}
          />
        )}

        {state.phase === "picker" && (
          <OutcomePicker plz={state.plz} options={state.options} />
        )}

        {state.phase === "none" && <OutcomeNone plz={state.plz} />}

        {state.phase === "error" && (
          <p
            role="alert"
            className="m-0 text-[13px] text-[#8A2E1E] leading-[1.5]"
          >
            {state.message}
          </p>
        )}
      </div>
    </div>
  );
}

function OutcomeSingle({
  plz,
  ortschaft,
  zoneNameDe,
  feeGross,
  minOrderGross,
}: {
  plz: string;
  ortschaft: string;
  zoneNameDe: string;
  feeGross: string;
  minOrderGross: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden
        className="w-5 h-5 bg-[#2F7A45] text-ivory grid place-items-center text-[11px] font-bold shrink-0 mt-0.5"
      >
        ✓
      </span>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-[15px] leading-[1.5] text-bark">
          Wir liefern nach{" "}
          <strong className="font-semibold tabular-nums">{plz}</strong>{" "}
          <strong className="font-semibold">{ortschaft}</strong>.
        </p>
        <p className="m-0 text-[13px] text-sage leading-[1.5]">
          Liefergebühr {formatChf(feeGross)} · Mindestbestellwert{" "}
          {formatChf(minOrderGross)} · Zone {zoneNameDe}
        </p>
      </div>
    </div>
  );
}

function OutcomePicker({
  plz,
  options,
}: {
  plz: string;
  options: Array<{
    ortschaft: string;
    feeGross: string;
    minOrderGross: string;
    zoneNameDe: string;
  }>;
}) {
  // Fee range — min/max of the options so an ambiguous PLZ never
  // gets quoted a single fee. PLZ 5415 is the live case: Nussbaumen
  // CHF 12 and Rieden CHF 14, so the range renders as 12.00 – 14.00.
  const fees = options.map((o) => Number(o.feeGross));
  const minFee = Math.min(...fees).toFixed(2);
  const maxFee = Math.max(...fees).toFixed(2);
  const minOrders = options.map((o) => Number(o.minOrderGross));
  const minOrder = Math.min(...minOrders).toFixed(2);
  const sameMin = minOrders.every((m) => m === minOrders[0]);
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden
        className="w-5 h-5 bg-[#2F7A45] text-ivory grid place-items-center text-[11px] font-bold shrink-0 mt-0.5"
      >
        ✓
      </span>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-[15px] leading-[1.5] text-bark">
          Wir liefern an PLZ{" "}
          <strong className="font-semibold tabular-nums">{plz}</strong>.
        </p>
        <p className="m-0 text-[13px] text-sage leading-[1.5]">
          {options.length} Ortschaften, Liefergebühr{" "}
          {minFee === maxFee
            ? formatChf(minFee)
            : `${formatChf(minFee)} – ${formatChf(maxFee)}`}{" "}
          je nach Ortschaft. Die Auswahl treffen Sie an der Kasse.
          {sameMin && (
            <>
              {" "}
              Mindestbestellwert {formatChf(minOrder)}.
            </>
          )}
        </p>
      </div>
    </div>
  );
}

function OutcomeNone({ plz }: { plz: string }) {
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden
        className="w-5 h-5 bg-bark text-ivory grid place-items-center text-[11px] font-bold shrink-0 mt-0.5"
      >
        —
      </span>
      <div className="flex flex-col gap-2">
        <p className="m-0 text-[15px] leading-[1.5] text-bark">
          Wir liefern noch nicht an PLZ{" "}
          <strong className="font-semibold tabular-nums">{plz}</strong>.
        </p>
        <p className="m-0 text-[13px] text-bark/75 leading-[1.5]">
          Zwei Alternativen: Abholung in unserer Werkstatt in Neuenhof —
          oder rufen Sie uns an, wir finden gemeinsam eine Lösung.
        </p>
        <div className="flex flex-wrap gap-2 mt-1">
          <a
            href="tel:+41565565609"
            className="inline-flex items-center gap-1.5 h-10 px-4 bg-bark text-ivory text-[13px] font-semibold hover:bg-rose transition-colors"
          >
            056 556 56 09
          </a>
          <a
            href="/ueber-uns"
            className="inline-flex items-center h-10 px-4 border border-bark text-bark text-[13px] font-semibold hover:bg-bark hover:text-ivory transition-colors"
          >
            Adresse & Öffnungszeiten
          </a>
        </div>
      </div>
    </div>
  );
}

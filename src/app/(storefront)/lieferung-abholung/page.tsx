import type { Metadata } from "next";
import Link from "next/link";
import { asc, inArray } from "drizzle-orm";
import { DeliveryCheck } from "@/components/storefront/delivery-check";
import { db } from "@/db/client";
import {
  deliveryZone,
  deliveryZonePlz,
  weeklySchedule,
} from "@/db/schema/delivery";
import { settings } from "@/db/schema/settings";
import { formatChf } from "@/lib/money";
import { tolerateBuildFailure } from "@/lib/cached-storefront";

// ISR: the zone table + settings are slow-moving. Admin edits in
// Einstellungen call revalidateTag to refresh if needed.
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Lieferung & Abholung",
  description:
    "Lieferzeiten, Postleitzahlen, Gebühren und Abholung bei Magenta Blumen in Neuenhof AG. Zwei Touren täglich, auch am Sonntag.",
  alternates: { canonical: "/lieferung-abholung" },
};

// Tour windows — single source of truth. Documented in CLAUDE.md
// ("two runs daily, 10:00–12:00 and 16:00–18:00") and in
// docs/storefront-copy-truth.md. The DB doesn't carry these as a
// dedicated column yet; delivery_run rows use window_start /
// window_end but that's instance-level, not schedule-level.
const RUN_WINDOWS = [
  { label: "Vormittag", range: "10:00 – 12:00" },
  { label: "Nachmittag", range: "16:00 – 18:00" },
] as const;

const DOW_DE = [
  "Sonntag",
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
] as const;

type ZoneRow = {
  id: number;
  nameDe: string;
  feeGross: string;
  minOrderGross: string;
  freeOverGross: string | null;
  sortOrder: number;
  plz: string[];
  ortschaften: string[];
};

async function fetchZonesWithPlz(): Promise<ZoneRow[]> {
  // Two queries, joined in memory. Avoids a grouping aggregation that
  // Drizzle doesn't express cleanly.
  const [zones, plzRows] = await Promise.all([
    db
      .select({
        id: deliveryZone.id,
        nameDe: deliveryZone.nameDe,
        feeGross: deliveryZone.feeGross,
        minOrderGross: deliveryZone.minOrderGross,
        freeOverGross: deliveryZone.freeOverGross,
        sortOrder: deliveryZone.sortOrder,
      })
      .from(deliveryZone)
      .orderBy(asc(deliveryZone.sortOrder), asc(deliveryZone.nameDe)),
    db
      .select({
        plz: deliveryZonePlz.plz,
        ortschaft: deliveryZonePlz.ortschaft,
        zoneId: deliveryZonePlz.zoneId,
      })
      .from(deliveryZonePlz)
      .orderBy(asc(deliveryZonePlz.plz)),
  ]);
  const byZone = new Map<number, { plz: Set<string>; ortschaften: string[] }>();
  for (const row of plzRows) {
    const bucket = byZone.get(row.zoneId) ?? {
      plz: new Set<string>(),
      ortschaften: [],
    };
    bucket.plz.add(row.plz);
    if (!bucket.ortschaften.includes(row.ortschaft)) {
      bucket.ortschaften.push(row.ortschaft);
    }
    byZone.set(row.zoneId, bucket);
  }
  return zones.map((z) => {
    const bucket = byZone.get(z.id);
    return {
      ...z,
      plz: bucket ? Array.from(bucket.plz).sort() : [],
      ortschaften: bucket?.ortschaften ?? [],
    };
  });
}

async function fetchThresholds(): Promise<{ globalMin: number; freeFrom: number }> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(
      inArray(settings.key, [
        "global_min_order_gross",
        "free_delivery_over_gross",
      ]),
    );
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const parse = (v: string | undefined, fallback: number): number => {
    if (!v) return fallback;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    globalMin: parse(byKey.get("global_min_order_gross"), 40),
    freeFrom: parse(byKey.get("free_delivery_over_gross"), 120),
  };
}

async function fetchSchedule() {
  return db
    .select({
      weekday: weeklySchedule.weekday,
      shopOpen: weeklySchedule.shopOpen,
      deliveryEnabled: weeklySchedule.deliveryEnabled,
      minLeadHours: weeklySchedule.minLeadHours,
    })
    .from(weeklySchedule)
    .orderBy(asc(weeklySchedule.weekday));
}

export default async function LieferungAbholungPage() {
  // Tolerate build-time DB absence: `next build` runs without a live
  // Postgres and this page is ISR-cacheable (revalidate = 300), so
  // the first real request hydrates it. Same pattern as
  // cached-storefront.ts helpers.
  const [zones, thresholds, schedule] = await Promise.all([
    tolerateBuildFailure(fetchZonesWithPlz, [] as ZoneRow[], "fetchZonesWithPlz"),
    tolerateBuildFailure(
      fetchThresholds,
      { globalMin: 40, freeFrom: 120 },
      "fetchThresholds",
    ),
    tolerateBuildFailure(
      fetchSchedule,
      [] as Awaited<ReturnType<typeof fetchSchedule>>,
      "fetchSchedule",
    ),
  ]);

  // Group zones by fee so the table reads "CHF 8 — Neuenhof" rather
  // than one row per zone, which gets long and repetitive.
  const byFee = new Map<string, ZoneRow[]>();
  for (const z of zones.filter((z) => Number(z.feeGross) > 0)) {
    const key = z.feeGross;
    const bucket = byFee.get(key) ?? [];
    bucket.push(z);
    byFee.set(key, bucket);
  }
  const feeGroups = Array.from(byFee.entries())
    .map(([fee, zs]) => ({ fee, zones: zs }))
    .sort((a, b) => Number(a.fee) - Number(b.fee));

  const totalZones = zones.length;
  const anyHigherMinimum = zones.some(
    (z) => Number(z.minOrderGross) > thresholds.globalMin,
  );

  return (
    <main className="max-w-[1120px] mx-auto px-4 lg:px-8 py-10 lg:py-16 pb-24 flex flex-col gap-14">
      {/* ======= Header ======= */}
      <header className="max-w-3xl flex flex-col gap-4">
        <p className="m-0 text-[13px] tracking-[0.14em] uppercase text-rose font-semibold">
          Lieferung & Abholung
        </p>
        <h1 className="m-0 font-display font-light text-bark text-[clamp(40px,4.8vw,60px)] leading-[1.05] tracking-[-0.02em]">
          Wohin, wann und{" "}
          <em className="italic text-rose">wie schnell.</em>
        </h1>
        <p className="m-0 text-[17px] text-bark/75 leading-[1.6]">
          Wir liefern selbst, mit unserem eigenen Van, in {totalZones}{" "}
          Ortschaften im Aargau und den angrenzenden Gemeinden. Zwei
          Touren täglich, auch sonntags. Alle Preise verstehen sich
          inklusive Mehrwertsteuer.
        </p>
      </header>

      {/* ======= Delivery check ======= */}
      <section aria-labelledby="dc">
        <h2 id="dc" className="sr-only">
          Postleitzahl prüfen
        </h2>
        <DeliveryCheck variant="home" />
      </section>

      {/* ======= Windows + cutoff ======= */}
      <section aria-labelledby="tz" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[12px] tracking-[0.14em] uppercase text-rose font-semibold">
            Lieferfenster
          </p>
          <h2
            id="tz"
            className="m-0 font-display font-light text-bark text-[clamp(28px,3vw,40px)] leading-[1.1]"
          >
            Zwei Touren pro Tag
          </h2>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {RUN_WINDOWS.map((w) => (
            <div
              key={w.label}
              className="bg-cream border border-mist p-6 flex flex-col gap-2"
            >
              <span className="text-[12px] tracking-[0.14em] uppercase text-sage font-semibold">
                {w.label}
              </span>
              <span className="font-display text-[1.8rem] text-bark leading-none tabular-nums">
                {w.range}
              </span>
            </div>
          ))}
        </div>

        <div className="bg-ivory border border-mist p-6 flex flex-col gap-3">
          <p className="m-0 text-[14px] text-bark leading-[1.6]">
            Bestellungen bis <strong>3 Stunden vor Tourbeginn</strong>{" "}
            werden am selben Tag geliefert. Für Lieferungen am{" "}
            <strong>Dienstag</strong> gilt eine Vorlaufzeit von{" "}
            <strong>24 Stunden</strong>, da der Laden an diesem Tag
            geschlossen ist.
          </p>
          <table className="w-full text-[14px]">
            <caption className="sr-only">Lieferzeiten pro Wochentag</caption>
            <thead>
              <tr className="text-left text-sage text-[12px] tracking-[0.1em] uppercase font-semibold border-b border-mist">
                <th className="py-2 pr-4 font-semibold">Tag</th>
                <th className="py-2 pr-4 font-semibold">Lieferung</th>
                <th className="py-2 pr-4 font-semibold">Vorlauf</th>
                <th className="py-2 font-semibold">Laden</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map((d) => (
                <tr key={d.weekday} className="border-b border-mist/60 last:border-b-0">
                  <td className="py-2.5 pr-4 text-bark font-medium">
                    {DOW_DE[d.weekday]}
                  </td>
                  <td className="py-2.5 pr-4 text-bark">
                    {d.deliveryEnabled ? "ja" : "nein"}
                  </td>
                  <td className="py-2.5 pr-4 text-bark tabular-nums">
                    {d.deliveryEnabled ? `${d.minLeadHours} Std.` : "—"}
                  </td>
                  <td className="py-2.5 text-bark">
                    {d.shopOpen ? "offen" : "geschlossen"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ======= Fees + minimums ======= */}
      <section aria-labelledby="pr" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[12px] tracking-[0.14em] uppercase text-rose font-semibold">
            Mindest & Gratis
          </p>
          <h2
            id="pr"
            className="m-0 font-display font-light text-bark text-[clamp(28px,3vw,40px)] leading-[1.1]"
          >
            Gebühren und Mindestbestellwert
          </h2>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="bg-cream border border-mist p-6 flex flex-col gap-2">
            <span className="text-[12px] tracking-[0.14em] uppercase text-sage font-semibold">
              Mindestbestellwert
            </span>
            <span className="font-display text-[1.6rem] text-bark leading-none tabular-nums">
              {formatChf(thresholds.globalMin.toFixed(2))}
            </span>
            <span className="text-[13px] text-sage leading-[1.5]">
              Geprüft auf die Produkt-Zwischensumme, ohne Karte und
              Transport.
              {anyHigherMinimum && (
                <>
                  {" "}Einzelne Zonen (Brugg Stadt, Untersiggenthal)
                  haben einen höheren Mindestbestellwert — siehe
                  Tabelle unten.
                </>
              )}
            </span>
          </div>
          <div className="bg-cream border border-mist p-6 flex flex-col gap-2">
            <span className="text-[12px] tracking-[0.14em] uppercase text-sage font-semibold">
              Gratis-Lieferung
            </span>
            <span className="font-display text-[1.6rem] text-bark leading-none tabular-nums">
              ab {formatChf(thresholds.freeFrom.toFixed(2))}
            </span>
            <span className="text-[13px] text-sage leading-[1.5]">
              Gilt in allen Zonen. Darunter kostet die Lieferung
              zonenabhängig CHF {Number(zones[0]?.feeGross ?? "8").toFixed(0)}
              {" "}bis CHF{" "}
              {Number(zones[zones.length - 1]?.feeGross ?? "20").toFixed(0)}.
            </span>
          </div>
        </div>
      </section>

      {/* ======= Zones table ======= */}
      <section aria-labelledby="zn" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[12px] tracking-[0.14em] uppercase text-rose font-semibold">
            Zonen
          </p>
          <h2
            id="zn"
            className="m-0 font-display font-light text-bark text-[clamp(28px,3vw,40px)] leading-[1.1]"
          >
            {totalZones} Zonen in der Region
          </h2>
          <p className="m-0 text-[14px] text-bark/70 leading-[1.6] max-w-3xl">
            Die Liste wird aus der Datenbank gezogen und ist damit stets
            synchron mit dem Bestellvorgang.
          </p>
        </div>

        <div className="overflow-x-auto border border-mist">
          <table className="w-full text-[14px]">
            <caption className="sr-only">
              Liefergebühren und Mindestbestellwerte pro Zone
            </caption>
            <thead>
              <tr className="text-left text-sage text-[11px] tracking-[0.12em] uppercase font-semibold bg-cream border-b border-mist">
                <th className="py-3 px-4 font-semibold">Gebühr</th>
                <th className="py-3 px-4 font-semibold">Zone(n)</th>
                <th className="py-3 px-4 font-semibold tabular-nums">
                  Mindest
                </th>
                <th className="py-3 px-4 font-semibold">PLZ</th>
              </tr>
            </thead>
            <tbody>
              {feeGroups.map((g) => {
                // Group-level min = highest min within the group (so
                // a visitor doesn't over-estimate their ceiling).
                const mins = g.zones.map((z) => Number(z.minOrderGross));
                const groupMin = Math.max(...mins);
                const allSame = mins.every((m) => m === mins[0]);
                const plzList = Array.from(
                  new Set(g.zones.flatMap((z) => z.plz)),
                ).sort();
                return (
                  <tr key={g.fee} className="border-b border-mist/60 last:border-b-0">
                    <td className="py-3 px-4 align-top tabular-nums font-semibold text-bark whitespace-nowrap">
                      {formatChf(g.fee)}
                    </td>
                    <td className="py-3 px-4 align-top text-bark leading-[1.5]">
                      {g.zones.map((z) => z.nameDe).join(", ")}
                    </td>
                    <td className="py-3 px-4 align-top tabular-nums text-bark whitespace-nowrap">
                      {allSame
                        ? formatChf(groupMin.toFixed(2))
                        : `ab ${formatChf(Math.min(...mins).toFixed(2))}`}
                    </td>
                    <td className="py-3 px-4 align-top text-sage tabular-nums text-[13px] leading-[1.5]">
                      {plzList.join(", ")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="m-0 text-[13px] text-sage leading-[1.6] max-w-3xl">
          Zwei PLZ-Besonderheiten: PLZ <strong>5415</strong> deckt zwei
          Ortschaften ab — Nussbaumen und Rieden — mit unterschiedlichen
          Gebühren. Bei der Eingabe an der Kasse wählen Sie die passende
          Ortschaft aus. <strong>Obersiggenthal</strong> ist eine
          Gemeinde ohne eigene PLZ; die drei Dörfer (Nussbaumen,
          Kirchdorf, Rieden) haben ihre eigenen Preise in der Tabelle.
        </p>
      </section>

      {/* ======= Abholung ======= */}
      <section aria-labelledby="ab" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[12px] tracking-[0.14em] uppercase text-rose font-semibold">
            Abholung
          </p>
          <h2
            id="ab"
            className="m-0 font-display font-light text-bark text-[clamp(28px,3vw,40px)] leading-[1.1]"
          >
            In unserer Werkstatt in Neuenhof
          </h2>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="bg-cream border border-mist p-6 flex flex-col gap-3">
            <span className="text-[12px] tracking-[0.14em] uppercase text-sage font-semibold">
              Adresse
            </span>
            <address className="not-italic text-[15px] text-bark leading-[1.6]">
              Magenta Blumen
              <br />
              Zürcherstrasse 142
              <br />
              5432 Neuenhof AG
            </address>
            <a
              href="tel:+41565565609"
              className="inline-flex items-center gap-2 text-[14px] font-semibold text-bark hover:text-rose transition-colors mt-1"
            >
              056 556 56 09
            </a>
          </div>
          <div className="bg-cream border border-mist p-6 flex flex-col gap-3">
            <span className="text-[12px] tracking-[0.14em] uppercase text-sage font-semibold">
              Öffnungszeiten
            </span>
            <p className="m-0 text-[14px] text-bark leading-[1.6]">
              Montag bis Freitag und am Wochenende geöffnet; am{" "}
              <strong>Dienstag geschlossen</strong>. Die genauen
              Zeiten geben wir Ihnen gern am Telefon durch —{" "}
              {/*
                FLAG: concrete opening times aren't captured in
                settings or any doc, so I'm not inventing them.
                When Sandra confirms exact hours, replace this
                paragraph with a weekday / open-time / close-time
                block mirroring the delivery-schedule table above.
              */}
              die Werkstatt ist klein und die Inhaberin oft im Van
              unterwegs.
            </p>
          </div>
        </div>

        <p className="m-0 text-[13px] text-sage leading-[1.6] max-w-3xl">
          Für die Abholung gilt kein Mindestbestellwert. Bitte bestellen
          Sie online oder telefonisch vor, so steht der Strauss bei
          Ihrer Ankunft bereit.
        </p>
      </section>

      {/* ======= AGB cross-link ======= */}
      <section className="bg-cream border border-mist p-6 lg:p-7 flex flex-col gap-3">
        <h2 className="m-0 font-display font-normal text-bark text-[1.3rem] leading-tight">
          Noch Fragen?
        </h2>
        <p className="m-0 text-[14px] text-bark/75 leading-[1.6] max-w-3xl">
          Die vollständigen Regeln — Stornierung, Nichtantreffen zu
          Hause, Lieferung ins Spital, Trauer- und Anlasslieferungen —
          stehen in unseren{" "}
          <Link
            href="/agb"
            className="underline underline-offset-2 text-rose hover:brightness-110"
          >
            Allgemeinen Geschäftsbedingungen
          </Link>
          . Wenn Sie telefonisch sprechen möchten:{" "}
          <a
            href="tel:+41565565609"
            className="underline underline-offset-2 text-rose hover:brightness-110"
          >
            056 556 56 09
          </a>
          .
        </p>
      </section>
    </main>
  );
}

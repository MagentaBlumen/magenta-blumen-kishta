import Link from "next/link";
import { DateTime } from "luxon";
import { auth } from "@/auth";
import {
  fetchActionableOrdersInRange,
  type ActionableOrder,
} from "@/lib/admin/heute";
import { todayZ } from "@/lib/checkout/time";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{ month?: string }>;
};

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] as const;
const MONTHS = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
] as const;

type Tour = "am" | "pm" | "event" | "other";

type DayData = {
  iso: string;
  day: number;
  weekday: number;
  inMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  byTour: Record<Tour, number>;
  total: number;
};

/**
 * Admin calendar. Month grid, six weeks deep, one tile per day.
 * Each tile breaks the day's actionable orders down by tour
 * (Vormittag / Nachmittag / Anlass) so Sandra sees load distribution
 * at a glance. Clicking a day deep-links to the Bestellungen screen
 * filtered to that date.
 */
export default async function AdminKalenderPage({ searchParams }: PageProps) {
  await auth();
  const sp = await searchParams;

  const today = todayZ();
  const todayIso = today.toISODate() ?? "";
  const monthAnchor = parseMonth(sp.month, today);

  // Six-week window: Monday-first grid covers the month plus leading
  // / trailing days from neighbouring months. ISO weekday Mo=1 … So=7.
  const firstOfMonth = monthAnchor.startOf("month");
  const gridStart = firstOfMonth.minus({ days: firstOfMonth.weekday - 1 });
  const gridEnd = gridStart.plus({ days: 41 }); // 6 weeks × 7 days − 1

  const fromIso = gridStart.toISODate() ?? "";
  const toIso = gridEnd.toISODate() ?? "";
  const orders = await fetchActionableOrdersInRange(fromIso, toIso);

  const byDate = new Map<string, ActionableOrder[]>();
  for (const o of orders) {
    const key = o.deliveryDate ?? "";
    if (!key) continue;
    const bucket = byDate.get(key);
    if (bucket) bucket.push(o);
    else byDate.set(key, [o]);
  }

  const days: DayData[] = [];
  for (let i = 0; i < 42; i++) {
    const d = gridStart.plus({ days: i });
    const iso = d.toISODate() ?? "";
    const dayOrders = byDate.get(iso) ?? [];
    const byTour: Record<Tour, number> = { am: 0, pm: 0, event: 0, other: 0 };
    for (const o of dayOrders) byTour[tourOf(o)] += 1;
    days.push({
      iso,
      day: d.day,
      weekday: d.weekday,
      inMonth: d.month === monthAnchor.month,
      isToday: iso === todayIso,
      isWeekend: d.weekday === 6 || d.weekday === 7,
      byTour,
      total: dayOrders.length,
    });
  }

  const prevMonth = monthAnchor.minus({ months: 1 }).toFormat("yyyy-LL");
  const nextMonth = monthAnchor.plus({ months: 1 }).toFormat("yyyy-LL");
  const title = `${MONTHS[monthAnchor.month - 1]} ${monthAnchor.year}`;
  const totalOrders = orders.filter(
    (o) => o.deliveryDate != null && isInMonth(o.deliveryDate, monthAnchor),
  ).length;

  return (
    <div className="adm-wrap">
      <div className="adm-head">
        <div className="adm-head__text">
          <h1 className="adm-title">{title}</h1>
          <p className="adm-sub">
            {totalOrders === 0
              ? "Keine Bestellungen"
              : totalOrders === 1
                ? "1 Bestellung"
                : `${totalOrders} Bestellungen`}
          </p>
        </div>
        <nav className="kal-nav" aria-label="Monat wählen">
          <Link
            href={`/admin/kalender?month=${prevMonth}`}
            className="kal-nav__btn"
            aria-label="Vorheriger Monat"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </Link>
          <Link href="/admin/kalender" className="kal-nav__today">
            Heute
          </Link>
          <Link
            href={`/admin/kalender?month=${nextMonth}`}
            className="kal-nav__btn"
            aria-label="Nächster Monat"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
          </Link>
        </nav>
      </div>

      <div className="kal-legend" aria-hidden>
        <span className="kal-legend__item">
          <span className="kal-dot kal-dot--am" /> Vormittag
        </span>
        <span className="kal-legend__item">
          <span className="kal-dot kal-dot--pm" /> Nachmittag
        </span>
        <span className="kal-legend__item">
          <span className="kal-dot kal-dot--event" /> Anlass
        </span>
      </div>

      <div className="kal">
        <div className="kal__dows" aria-hidden>
          {WEEKDAYS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="kal__grid" role="grid" aria-label={`Kalender ${title}`}>
          {days.map((d) => (
            <DayCell key={d.iso} data={d} monthName={MONTHS[monthAnchor.month - 1]} />
          ))}
        </div>
      </div>
    </div>
  );
}

function DayCell({
  data,
  monthName,
}: {
  data: DayData;
  monthName: string;
}) {
  const classes = ["kal__cell"];
  if (!data.inMonth) classes.push("is-muted");
  if (data.isToday) classes.push("is-today");
  if (data.isWeekend) classes.push("is-weekend");
  if (data.total === 0) classes.push("is-empty");

  const cellHref = `/admin?tag=${data.iso}`;

  const content = (
    <>
      <div className="kal__cell-head">
        <span className="kal__date">
          {data.isToday && (
            <span className="kal__today-dot" aria-hidden />
          )}
          {data.day}
        </span>
        {data.total > 0 && (
          <span className="kal__count" aria-label={`${data.total} Bestellungen`}>
            {data.total}
          </span>
        )}
      </div>
      {data.total > 0 && (
        <div className="kal__tours">
          {data.byTour.am > 0 && (
            <span className="kal__tour kal__tour--am">
              <span className="kal-dot kal-dot--am" aria-hidden />
              <span className="kal__tour-label">Vorm.</span>
              <span className="kal__tour-count">{data.byTour.am}</span>
            </span>
          )}
          {data.byTour.pm > 0 && (
            <span className="kal__tour kal__tour--pm">
              <span className="kal-dot kal-dot--pm" aria-hidden />
              <span className="kal__tour-label">Nachm.</span>
              <span className="kal__tour-count">{data.byTour.pm}</span>
            </span>
          )}
          {data.byTour.event > 0 && (
            <span className="kal__tour kal__tour--event">
              <span className="kal-dot kal-dot--event" aria-hidden />
              <span className="kal__tour-label">Anlass</span>
              <span className="kal__tour-count">{data.byTour.event}</span>
            </span>
          )}
          {data.byTour.other > 0 && (
            <span className="kal__tour kal__tour--other">
              <span className="kal__tour-label">Weitere</span>
              <span className="kal__tour-count">{data.byTour.other}</span>
            </span>
          )}
        </div>
      )}
    </>
  );

  if (data.total === 0 && !data.isToday) {
    return (
      <div className={classes.join(" ")} role="gridcell">
        {content}
      </div>
    );
  }
  return (
    <Link
      href={cellHref}
      className={classes.join(" ")}
      role="gridcell"
      aria-label={`${data.day}. ${monthName} · ${data.total} Bestellungen`}
    >
      {content}
    </Link>
  );
}

function tourOf(o: ActionableOrder): Tour {
  if (o.fulfilment === "timed") return "event";
  if (o.fulfilment === "run") {
    if (o.sortTime?.startsWith("10")) return "am";
    if (o.sortTime?.startsWith("16")) return "pm";
  }
  return "other";
}

function parseMonth(raw: string | undefined, fallback: DateTime): DateTime {
  if (!raw) return fallback.startOf("month");
  const dt = DateTime.fromFormat(raw, "yyyy-LL", { zone: "Europe/Zurich" });
  return dt.isValid ? dt.startOf("month") : fallback.startOf("month");
}

function isInMonth(iso: string, anchor: DateTime): boolean {
  return iso.startsWith(anchor.toFormat("yyyy-LL"));
}

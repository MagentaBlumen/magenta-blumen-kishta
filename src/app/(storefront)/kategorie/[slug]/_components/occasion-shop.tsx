"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ProductCard,
  type ProductCardData,
} from "@/components/storefront/product-card";
import "./filter.css";

/**
 * Filter sidebar + product grid for occasion-kind category pages.
 *
 * Ported from docs/references/magenta-filter-sidebar.html — the
 * reference's vanilla-JS logic rewritten in React, keeping every class
 * name, every interaction, every ARIA bit. OR within a group, AND
 * between groups. Counts + disabled state recomputed on every
 * selection change. URL stays in sync via `window.history.replaceState`
 * so back/forward and reload preserve state without re-running the
 * server component.
 *
 * On a per-occasion URL (e.g. /kategorie/liebe) the slug is locked in
 * the Anlass group: pre-ticked, not unchackable. Users can ADD more
 * occasions to broaden the view; to see Liebe without Liebe they go
 * to /kategorie/alle-anlaesse via breadcrumb. The alternative — let
 * them untick and silently redirect — meant the URL stopped matching
 * what they saw.
 */

type FacetOption = {
  id: string;
  label: string;
  swatch?: string | null;
};

type PriceBucket = {
  id: string;
  label: string;
  min?: number;
  max?: number;
};

export type ProductWithFacets = ProductCardData & {
  anlass: string[];
  saison: string[];
  farbe: string[];
  preis: number | null;
  verfuegbar: boolean;
};

type GroupId = "anlass" | "saison" | "farbe" | "preis" | "verfuegbar";

type Group = {
  id: GroupId;
  label: string;
  attr: "anlass" | "saison" | "farbe" | "preis" | "verfuegbar";
  kind: "words" | "range" | "flag";
  options: Array<FacetOption | PriceBucket>;
};

type SortKey = "empfohlen" | "preis-auf" | "preis-ab";

const SORTS: Array<{ id: SortKey; label: string }> = [
  { id: "empfohlen", label: "Empfohlen" },
  { id: "preis-auf", label: "Preis aufsteigend" },
  { id: "preis-ab", label: "Preis absteigend" },
];

const OPEN_BY_DEFAULT: GroupId[] = ["anlass", "verfuegbar"];
const BREAKPOINT_PX = 960;

const CHEVRON = (
  <svg
    className="mb-chevron"
    width="12"
    height="8"
    viewBox="0 0 12 8"
    aria-hidden="true"
  >
    <path
      d="M1 1.5l5 5 5-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const CROSS = (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M2.5 2.5l7 7M9.5 2.5l-7 7"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const BUNT_GRADIENT =
  "conic-gradient(from 0deg, #F5F0E6, #E8A0BF, #C1272D, #E8853B, #F2C744, #6A8F4F, #6B5B95, #E4D9E8, #F5F0E6)";

function produkte(n: number, dative = false): string {
  if (n === 1) return "1 Produkt";
  return `${n} ${dative ? "Produkten" : "Produkte"}`;
}

export type OccasionShopProps = {
  products: ProductWithFacets[];
  occasions: FacetOption[];
  seasons: FacetOption[];
  colours: FacetOption[];
  priceBuckets: PriceBucket[];
  /** When set, this slug is pre-ticked and non-removable in the Anlass
   *  group. Null on /kategorie/alle-anlaesse. */
  lockedOccasion: string | null;
  /** Rendered at the end of the grid. See WunschTile — it carries the
   *  tel: link forward from the deleted category-browser. */
  wunschTile: React.ReactNode;
  /** Initial URL state parsed server-side so the first paint is
   *  correct even before hydration. */
  initialSelections: Partial<Record<GroupId, string[]>>;
  initialSort: SortKey;
};

export function OccasionShop(props: OccasionShopProps) {
  const {
    products,
    occasions,
    seasons,
    colours,
    priceBuckets,
    lockedOccasion,
    wunschTile,
    initialSelections,
    initialSort,
  } = props;

  const groups: Group[] = useMemo(
    () => [
      {
        id: "anlass",
        label: "Anlass",
        attr: "anlass",
        kind: "words",
        options: occasions,
      },
      {
        id: "saison",
        label: "Saison & Feiertage",
        attr: "saison",
        kind: "words",
        options: seasons,
      },
      {
        id: "farbe",
        label: "Farbe",
        attr: "farbe",
        kind: "words",
        options: colours,
      },
      {
        id: "preis",
        label: "Preis",
        attr: "preis",
        kind: "range",
        options: priceBuckets,
      },
      {
        id: "verfuegbar",
        label: "Verfügbarkeit",
        attr: "verfuegbar",
        kind: "flag",
        // Reference's "Lieferung · Heute lieferbar" is a static
        // approximation of product.isAvailable — we can't predict
        // run capacity inside an ISR window (rule 2).
        options: [{ id: "verfuegbar", label: "Verfügbar" }],
      },
    ],
    [occasions, seasons, colours, priceBuckets],
  );
  const groupById = useMemo(() => {
    const m: Partial<Record<GroupId, Group>> = {};
    for (const g of groups) m[g.id] = g;
    return m;
  }, [groups]);

  const [selections, setSelections] = useState<Record<GroupId, Set<string>>>(
    () => {
      const next: Record<GroupId, Set<string>> = {
        anlass: new Set(),
        saison: new Set(),
        farbe: new Set(),
        preis: new Set(),
        verfuegbar: new Set(),
      };
      for (const g of groups) {
        for (const v of initialSelections[g.id] ?? []) {
          if (g.options.some((o) => o.id === v)) next[g.id].add(v);
        }
      }
      // Locked occasion is always ticked.
      if (lockedOccasion) next.anlass.add(lockedOccasion);
      return next;
    },
  );
  const [sort, setSort] = useState<SortKey>(initialSort);
  const [open, setOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>(
    () => ({
      anlass: OPEN_BY_DEFAULT.includes("anlass") || !!lockedOccasion,
      saison: OPEN_BY_DEFAULT.includes("saison"),
      farbe: OPEN_BY_DEFAULT.includes("farbe"),
      preis: OPEN_BY_DEFAULT.includes("preis"),
      verfuegbar: OPEN_BY_DEFAULT.includes("verfuegbar"),
    }),
  );

  const panelRef = useRef<HTMLDivElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  /* ---------- matching ---------- */
  const matchOption = useCallback(
    (g: Group, p: ProductWithFacets, o: FacetOption | PriceBucket): boolean => {
      if (g.kind === "range") {
        const v = p.preis;
        if (v == null) return false;
        const b = o as PriceBucket;
        return (b.min == null || v > b.min) && (b.max == null || v <= b.max);
      }
      if (g.kind === "flag") {
        if (g.id === "verfuegbar") return p.verfuegbar;
        return false;
      }
      const list = (p[g.attr] as string[]) ?? [];
      return list.includes(o.id);
    },
    [],
  );

  const passesGroup = useCallback(
    (p: ProductWithFacets, g: Group, sel: Set<string>): boolean => {
      if (sel.size === 0) return true;
      return g.options.some((o) => sel.has(o.id) && matchOption(g, p, o));
    },
    [matchOption],
  );

  const passes = useCallback(
    (p: ProductWithFacets, exceptGroupId: GroupId | null): boolean => {
      return groups.every(
        (g) => g.id === exceptGroupId || passesGroup(p, g, selections[g.id]),
      );
    },
    [groups, passesGroup, selections],
  );

  /* ---------- derived state ---------- */
  const visibleProducts = useMemo(() => {
    const filtered = products.filter((p) => passes(p, null));
    const sorted = filtered.slice();
    if (sort === "preis-auf" || sort === "preis-ab") {
      sorted.sort((a, b) => {
        const pa = a.preis ?? Number.POSITIVE_INFINITY;
        const pb = b.preis ?? Number.POSITIVE_INFINITY;
        // Enquiry / no-price products land last in both directions.
        if (pa === Number.POSITIVE_INFINITY && pb === Number.POSITIVE_INFINITY)
          return a.slug.localeCompare(b.slug);
        if (pa === Number.POSITIVE_INFINITY) return 1;
        if (pb === Number.POSITIVE_INFINITY) return -1;
        return sort === "preis-auf" ? pa - pb : pb - pa;
      });
    }
    return sorted;
  }, [products, passes, sort]);

  const activeTags = useMemo(() => {
    const out: Array<{ group: Group; option: FacetOption | PriceBucket }> = [];
    for (const g of groups) {
      for (const o of g.options) {
        if (selections[g.id].has(o.id)) out.push({ group: g, option: o });
      }
    }
    return out;
  }, [groups, selections]);

  // Locked occasion counts as auto-selected, not "applied by the
  // user". The mobile-bar badge and the Alle löschen button only
  // show when the user has actually chosen something beyond the
  // locked state.
  const userActive = useMemo(
    () => activeTags.filter((t) => !(lockedOccasion && t.option.id === lockedOccasion)).length,
    [activeTags, lockedOccasion],
  );

  // Option-level counts: how many products match the full filter set
  // if ONLY this option were toggled on in its group.
  const optionCount = useCallback(
    (g: Group, o: FacetOption | PriceBucket): number => {
      return products.reduce(
        (n, p) => (passes(p, g.id) && matchOption(g, p, o) ? n + 1 : n),
        0,
      );
    },
    [products, passes, matchOption],
  );

  /* ---------- URL sync ---------- */
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      for (const g of groups) {
        // When the Anlass group only carries the locked occasion,
        // drop the param — the slug already carries that state in
        // the URL path, no need to duplicate it in the query.
        const values = Array.from(selections[g.id]);
        const persisted =
          g.id === "anlass" && lockedOccasion
            ? values.filter((v) => v !== lockedOccasion)
            : values;
        if (persisted.length > 0) params.set(g.id, persisted.join(","));
        else params.delete(g.id);
      }
      if (sort !== "empfohlen") params.set("sort", sort);
      else params.delete("sort");
      const qs = params.toString().replace(/%2C/g, ",");
      const next =
        window.location.pathname +
        (qs ? "?" + qs : "") +
        window.location.hash;
      window.history.replaceState(window.history.state, "", next);
    } catch {
      // History API unavailable (e.g. sandboxed iframe). Filtering still works.
    }
  }, [selections, sort, groups, lockedOccasion]);

  /* ---------- actions ---------- */
  const toggleOption = useCallback(
    (groupId: GroupId, optionId: string, checked: boolean) => {
      setSelections((prev) => {
        const next = { ...prev, [groupId]: new Set(prev[groupId]) };
        // Guard: the locked occasion can't be unticked.
        if (
          groupId === "anlass" &&
          lockedOccasion &&
          optionId === lockedOccasion &&
          !checked
        )
          return prev;
        if (checked) next[groupId].add(optionId);
        else next[groupId].delete(optionId);
        return next;
      });
    },
    [lockedOccasion],
  );

  const clearAll = useCallback(() => {
    setSelections({
      anlass: new Set(lockedOccasion ? [lockedOccasion] : []),
      saison: new Set(),
      farbe: new Set(),
      preis: new Set(),
      verfuegbar: new Set(),
    });
    (open ? closeBtnRef : countRef).current?.focus();
  }, [lockedOccasion, open]);

  const removeTag = useCallback(
    (groupId: GroupId, optionId: string) => {
      if (
        groupId === "anlass" &&
        lockedOccasion &&
        optionId === lockedOccasion
      )
        return;
      toggleOption(groupId, optionId, false);
    },
    [lockedOccasion, toggleOption],
  );

  /* ---------- drawer (phone) ---------- */
  const openDrawer = useCallback(() => {
    if (window.innerWidth >= BREAKPOINT_PX) return;
    lastFocusRef.current = document.activeElement as HTMLElement;
    setOpen(true);
  }, []);
  const closeDrawer = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    if (open) {
      document.documentElement.classList.add("mb-noscroll");
      const t = window.setTimeout(() => closeBtnRef.current?.focus(), 30);
      return () => {
        window.clearTimeout(t);
        document.documentElement.classList.remove("mb-noscroll");
      };
    }
  }, [open]);

  // Return focus to the opener after closing.
  useEffect(() => {
    if (!open && lastFocusRef.current && document.contains(lastFocusRef.current)) {
      // Only refocus when a drawer has actually been open — otherwise
      // the initial render would steal focus to the Filter button.
      const last = lastFocusRef.current;
      lastFocusRef.current = null;
      window.setTimeout(() => last.focus(), 0);
    }
  }, [open]);

  // Close drawer when the viewport crosses the breakpoint.
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${BREAKPOINT_PX}px)`);
    const onChange = () => {
      if (mq.matches && open) setOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [open]);

  // Esc + focus trap.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDrawer();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const panel = panelRef.current;
      const nodes = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button, [href], input, select, summary, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (el) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0,
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, closeDrawer]);

  /* ---------- render ---------- */
  const visibleCount = visibleProducts.length;
  const total = products.length;
  const applyLabel =
    visibleCount === 0
      ? "Keine Treffer"
      : `${produkte(visibleCount)} anzeigen`;

  return (
    <section className="mb-shop" aria-label="Produkte">
      {/* Phone only: Filter + Sortieren bar */}
      <div className="mb-mobilebar">
        <button
          ref={openBtnRef}
          type="button"
          className="mb-mobilebar__btn"
          onClick={openDrawer}
          aria-controls="mb-filter-panel"
          aria-expanded={open}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M2 4.5h8M14 4.5h2M2 13.5h2M8 13.5h8" />
            <circle cx="12" cy="4.5" r="2" />
            <circle cx="6" cy="13.5" r="2" />
          </svg>
          Filter
          {userActive > 0 && (
            <span className="mb-badge">
              {userActive}
              <span className="mb-sr"> aktiv</span>
            </span>
          )}
        </button>
        <span className="mb-mobilebar__sep" aria-hidden="true" />
        <label className="mb-mobilebar__btn mb-mobilebar__sort">
          <svg
            width="16"
            height="18"
            viewBox="0 0 16 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4.5 15V3M1.5 6l3-3 3 3M11.5 3v12M8.5 12l3 3 3-3" />
          </svg>
          Sortieren
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            aria-label="Sortieren nach"
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {open && (
        <div
          className="mb-backdrop is-visible"
          onClick={closeDrawer}
          aria-hidden="true"
        />
      )}

      <aside
        id="mb-filter-panel"
        className={`mb-panel${open ? " is-open" : ""}`}
        aria-labelledby="mb-filter-title"
        role={open ? "dialog" : undefined}
        aria-modal={open ? "true" : undefined}
        ref={panelRef}
      >
        <div className="mb-panel__head">
          <h2 id="mb-filter-title" className="mb-panel__title">
            Filter
          </h2>
          {userActive > 0 && (
            <button type="button" className="mb-link" onClick={clearAll}>
              Alle löschen
            </button>
          )}
          <button
            ref={closeBtnRef}
            type="button"
            className="mb-panel__close"
            onClick={closeDrawer}
            aria-label="Filter schliessen"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M2.5 2.5l11 11M13.5 2.5l-11 11"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="mb-panel__body">
          {groups.map((g) => {
            // Hide options no product in the whole shop carries.
            const usable = g.options.filter((o) =>
              products.some((p) => matchOption(g, p, o)),
            );
            if (usable.length === 0) return null;
            const sel = selections[g.id];
            const groupActive = Array.from(sel).filter(
              (id) => !(g.id === "anlass" && lockedOccasion === id),
            ).length;
            return (
              <details
                key={g.id}
                className="mb-group"
                data-group={g.id}
                open={openGroups[g.id]}
                onToggle={(e) => {
                  setOpenGroups((prev) => ({
                    ...prev,
                    [g.id]: (e.target as HTMLDetailsElement).open,
                  }));
                }}
              >
                <summary className="mb-group__head">
                  <span className="mb-group__label">
                    {g.label}
                    {groupActive > 0 && (
                      <span className="mb-badge">
                        {groupActive}
                        <span className="mb-sr"> ausgewählt</span>
                      </span>
                    )}
                  </span>
                  {CHEVRON}
                </summary>
                <fieldset className="mb-group__body">
                  <legend className="mb-sr">{g.label}</legend>
                  {usable.map((o) => {
                    const checked = sel.has(o.id);
                    const locked =
                      g.id === "anlass" &&
                      lockedOccasion != null &&
                      o.id === lockedOccasion;
                    const count = optionCount(g, o);
                    const disabled = !checked && count === 0;
                    const classes = [
                      "mb-opt",
                      disabled ? "is-disabled" : "",
                      locked ? "is-locked" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    const swatch =
                      "swatch" in o ? (o as FacetOption).swatch : undefined;
                    return (
                      <label key={o.id} className={classes}>
                        <input
                          type="checkbox"
                          name={g.id}
                          value={o.id}
                          checked={checked}
                          disabled={disabled || locked}
                          onChange={(e) =>
                            toggleOption(g.id, o.id, e.target.checked)
                          }
                        />
                        {g.id === "farbe" && (
                          <span
                            className="mb-opt__swatch"
                            style={
                              {
                                "--sw": swatch ?? BUNT_GRADIENT,
                              } as React.CSSProperties
                            }
                            aria-hidden="true"
                          />
                        )}
                        <span className="mb-opt__label">{o.label}</span>
                        {locked ? (
                          <span className="mb-opt__locked">
                            <span className="mb-sr">aktuelle Kategorie</span>
                            <span aria-hidden="true">· aktuell</span>
                          </span>
                        ) : (
                          <span className="mb-opt__count">({count})</span>
                        )}
                      </label>
                    );
                  })}
                </fieldset>
              </details>
            );
          })}
        </div>

        <div className="mb-panel__foot">
          <button
            type="button"
            className="mb-btn mb-btn--primary"
            onClick={closeDrawer}
          >
            {applyLabel}
          </button>
        </div>
      </aside>

      <div className="mb-results">
        <div className="mb-results__bar">
          <p
            ref={countRef}
            className="mb-count"
            tabIndex={-1}
            aria-live="polite"
          >
            {userActive > 0 ? (
              <>
                <strong>{visibleCount}</strong> von {produkte(total, true)}
              </>
            ) : (
              <>
                <strong>{total}</strong>{" "}
                {total === 1 ? "Produkt" : "Produkte"}
              </>
            )}
          </p>
          <div className="mb-sort">
            <label htmlFor="mb-sort-desktop">Sortieren nach</label>
            <div className="mb-select">
              <select
                id="mb-sort-desktop"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
              >
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {activeTags.length > 0 && (
          <div className="mb-tags">
            {activeTags.map(({ group, option }) => {
              const locked =
                group.id === "anlass" &&
                lockedOccasion != null &&
                option.id === lockedOccasion;
              if (locked) return null;
              const g = groupById[group.id];
              if (!g) return null;
              return (
                <button
                  key={`${group.id}:${option.id}`}
                  type="button"
                  className="mb-tag"
                  onClick={() => removeTag(group.id, option.id)}
                  aria-label={`Filter ${option.label} entfernen`}
                >
                  {option.label}
                  {CROSS}
                </button>
              );
            })}
            {userActive > 0 && (
              <button
                type="button"
                className="mb-link mb-tags__clear"
                onClick={clearAll}
              >
                Alle löschen
              </button>
            )}
          </div>
        )}

        {visibleProducts.length === 0 ? (
          <div className="mb-empty">
            <p>Keine Produkte für diese Auswahl.</p>
            <button
              type="button"
              className="mb-btn mb-btn--ghost"
              onClick={clearAll}
            >
              Filter zurücksetzen
            </button>
          </div>
        ) : (
          <ul className="mb-grid">
            {visibleProducts.map((p) => (
              <li key={p.slug}>
                <ProductCard product={p} />
              </li>
            ))}
            <li>{wunschTile}</li>
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Local fallback to keep WunschTile reachable from this file without
 * forcing the server component to inject it as a child. Not used when
 * the parent passes wunschTile via props.
 */
export function WunschTileFallback() {
  return (
    <Link
      href="tel:+41565565609"
      className="flex flex-col justify-between gap-3 h-full min-h-[300px] p-6 bg-[#9D1658] text-ivory rounded-md hover:bg-[#8A1550] transition-colors"
    >
      <span className="text-[11px] tracking-[0.14em] uppercase font-semibold opacity-85">
        Nichts Passendes dabei?
      </span>
      <span className="font-display text-[1.6rem] leading-[1.15]">
        Wunschstrauss <em className="italic">anfragen</em>
      </span>
      <span className="text-[14px] opacity-90">
        056 556 56 09
      </span>
    </Link>
  );
}

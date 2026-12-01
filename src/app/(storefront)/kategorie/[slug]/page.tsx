import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProductCard, type ProductCardData } from "@/components/storefront/product-card";
import { minPrice } from "@/lib/money";
import {
  getCategoriesByKind,
  getCategoryBySlug,
  getProductsInCategory,
} from "@/lib/cached-storefront";

export const revalidate = 300;

type SortKey = "neu" | "preis-auf" | "preis-ab";

const SORT_KEYS: readonly SortKey[] = ["neu", "preis-auf", "preis-ab"] as const;
const DEFAULT_SORT: SortKey = "neu";
const PAGE_SIZE = 24;

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ sort?: string; page?: string }>;
};

/**
 * Slug -> hero image. Categories don't carry an image_url column yet
 * (skipped the schema change until Sandra decides whether every
 * category deserves one). Unmapped slugs fall back to the shop cover.
 */
const CATEGORY_HERO_IMAGES: Record<string, string> = {
  geburtstag: "/images/birthday.jpg",
  liebe: "/images/valentines.jpeg",
  danke: "/images/danke.jpg",
  trauer: "/images/funeral.jpg",
  blumenstraeusse: "/images/daughter-about-to-suprise-mom-with-flowers.jpg",
  rosen: "/images/kaboompics_beautiful-bouquet-of-white-flowers-on-a-table-2778.jpg",
  trockenblumen: "/images/kaboompics_multi-colored-flowers-in-vases-5924.jpg",
};
const CATEGORY_HERO_FALLBACK = "/images/FrontCoverPageImage.jpg";

function parseSort(raw: string | undefined): SortKey {
  if (raw && (SORT_KEYS as readonly string[]).includes(raw)) return raw as SortKey;
  return DEFAULT_SORT;
}

function parsePage(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const sp = await searchParams;
  const cat = await getCategoryBySlug(slug);
  if (!cat) return { title: "Kategorie nicht gefunden" };

  const sort = parseSort(sp.sort);
  const page = parsePage(sp.page);
  const isVariant = sort !== DEFAULT_SORT || page > 1;

  const kind = cat.kind === "occasion" ? "Anlass" : "Sortiment";
  return {
    title: cat.nameDe,
    description: `${cat.nameDe} · ${kind} bei Magenta Blumen. Blumen aus Neuenhof, Lieferung im Aargau.`,
    // Every sort / page variant canonicalises back to the base URL
    // so Google doesn't index a dozen near-duplicates per category.
    alternates: { canonical: `/kategorie/${slug}` },
    // Sorted or paginated views are explicitly non-indexable. They
    // stay followable so the crawler can still reach every product.
    robots: isVariant ? { index: false, follow: true } : undefined,
  };
}

/**
 * Sort cards per the URL's `?sort=`. Rules:
 *   - "neu" (default): newest first by `createdAt`, stable fallback
 *     to slug.
 *   - "preis-auf" / "preis-ab": by the cheapest available variant
 *     price. **Enquiry-priced products land LAST in both directions
 *     rather than guessing a value for them** — see task 22's
 *     "Sorting a mix of pricing modes" rule.
 */
function sortCards(cards: ProductCardData[], sort: SortKey): ProductCardData[] {
  const copy = cards.slice();
  if (sort === "neu") {
    copy.sort((a, b) => {
      const ta = a.createdAt?.getTime() ?? 0;
      const tb = b.createdAt?.getTime() ?? 0;
      if (tb !== ta) return tb - ta;
      return a.slug.localeCompare(b.slug);
    });
    return copy;
  }
  copy.sort((a, b) => {
    const pa = cheapestPrice(a);
    const pb = cheapestPrice(b);
    // Enquiry-priced (no number) go to the bottom in either direction.
    if (pa === null && pb === null) return a.slug.localeCompare(b.slug);
    if (pa === null) return 1;
    if (pb === null) return -1;
    return sort === "preis-auf" ? pa - pb : pb - pa;
  });
  return copy;
}

function cheapestPrice(p: ProductCardData): number | null {
  if (p.pricingMode === "enquiry") return null;
  const m = minPrice(p.variantPrices);
  if (!m) return null;
  const n = Number(m);
  return Number.isFinite(n) ? n : null;
}

/**
 * Build a URL for the same category with different `sort` / `page`
 * values. Omit defaults so the base URL stays canonical-shaped
 * (`/kategorie/<slug>` rather than `/kategorie/<slug>?sort=neu&page=1`).
 */
function categoryUrl(slug: string, sort: SortKey, page: number): string {
  const params = new URLSearchParams();
  if (sort !== DEFAULT_SORT) params.set("sort", sort);
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `/kategorie/${slug}?${qs}` : `/kategorie/${slug}`;
}

export default async function CategoryPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const sp = await searchParams;
  const sort = parseSort(sp.sort);
  const requestedPage = parsePage(sp.page);

  const cat = await getCategoryBySlug(slug);
  if (!cat) notFound();

  const allCards = await getProductsInCategory(cat.id, cat.slug);
  const heroImage = CATEGORY_HERO_IMAGES[cat.slug] ?? CATEGORY_HERO_FALLBACK;
  const eyebrow = cat.kind === "occasion" ? "Nach Anlass" : "Nach Sortiment";

  // Enrich cards with the "Heute lieferbar / Auf Anfrage" tag the
  // product card renders in its top-left corner.
  const enriched = allCards.map((p) => {
    let tag: string | null = null;
    if (p.pricingMode === "enquiry") tag = "Auf Anfrage";
    else if (p.isAvailable) tag = "Heute lieferbar";
    return { ...p, tag };
  });

  const sorted = sortCards(enriched, sort);
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  // Clamp requestedPage so a stale `?page=99` doesn't 404 when the
  // catalogue shrinks. Last page is used instead.
  const page = Math.min(requestedPage, totalPages);
  const startIdx = (page - 1) * PAGE_SIZE;
  const pageCards = sorted.slice(startIdx, startIdx + PAGE_SIZE);

  // Occasion chip row: only on occasion-kind pages. Fetch ALL occasion
  // categories so the chips can switch between them.
  const occasionChips =
    cat.kind === "occasion" ? await getCategoriesByKind("occasion") : [];

  const { titleMain, titleItalic } = splitTitle(cat.nameDe);

  return (
    <>
      {/* ========== Photo banner ========== */}
      <section className="relative overflow-hidden bg-[#3A2E2C] text-ivory">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={heroImage}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover object-[center_40%]"
        />
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg, rgba(43,29,27,0.78) 0%, rgba(43,29,27,0.45) 45%, rgba(43,29,27,0.05) 80%)",
          }}
        />
        <div className="relative z-10 max-w-[1280px] mx-auto px-4 lg:px-8 py-7 pb-14 min-h-[360px] flex flex-col justify-between gap-10">
          <nav
            aria-label="Brotkrümelnavigation"
            className="text-[13px] flex flex-wrap gap-2 text-ivory/85"
          >
            <Link href="/" className="hover:text-ivory transition-colors">
              Startseite
            </Link>
            <span aria-hidden>/</span>
            <span aria-current="page" className="text-ivory">
              {cat.nameDe}
            </span>
          </nav>

          <div className="flex flex-wrap items-end justify-between gap-4 gap-x-12">
            <div className="flex flex-col gap-3.5 max-w-[640px]">
              <p className="m-0 text-[13px] tracking-[0.14em] uppercase text-blush font-semibold">
                {eyebrow}
              </p>
              <h1 className="m-0 font-display font-light text-ivory text-[clamp(44px,5.2vw,72px)] leading-[1.02] tracking-[-0.02em]">
                {titleMain}
                {titleItalic && (
                  <>
                    {" "}
                    <em className="italic">{titleItalic}</em>
                  </>
                )}
              </h1>
              <p className="m-0 text-[17px] text-ivory/90 leading-[1.6]">
                Von Hand gebunden in Neuenhof und mit unserem eigenen Van
                geliefert — zweimal täglich, auch am Sonntag.
              </p>
            </div>

            <div className="flex items-center gap-3 px-4 py-3.5 rounded bg-ivory text-bark shadow-lg">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-rose flex-shrink-0"
                aria-hidden
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              <div className="flex flex-col">
                <span className="text-[12px] font-semibold tracking-[0.1em] uppercase text-sage">
                  Zwei Touren täglich
                </span>
                <span className="text-[15px] text-bark">
                  <strong className="font-semibold">10:00 &amp; 16:00</strong>
                  <span className="text-bark/70"> · auch sonntags</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <main className="max-w-[1280px] mx-auto px-4 lg:px-8 py-10 lg:py-12 flex flex-col gap-10">
        {/* Occasion chips — only on occasion pages */}
        {occasionChips.length > 0 && (
          <nav aria-label="Anlass wählen" className="flex flex-wrap gap-2">
            {occasionChips.map((c) => {
              const active = c.slug === cat.slug;
              return (
                <Link
                  key={c.slug}
                  href={`/kategorie/${c.slug}`}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex items-center h-11 px-5 rounded-full border text-[14px] transition-colors ${
                    active
                      ? "bg-bark border-bark text-ivory font-semibold"
                      : "border-bark/20 text-bark/70 font-medium hover:border-bark hover:text-bark"
                  }`}
                >
                  {c.nameDe}
                </Link>
              );
            })}
          </nav>
        )}

        {sorted.length === 0 ? (
          <div className="rounded-lg border border-dashed border-mist p-12 text-center text-sage text-[0.9rem] max-w-2xl mx-auto">
            Zurzeit keine Produkte in dieser Kategorie — bitte rufen Sie uns
            an, wir helfen gern:{" "}
            <a href="tel:+41565565609" className="text-rose hover:underline">
              056 556 56 09
            </a>
            .
          </div>
        ) : (
          <div className="flex flex-col gap-10">
            {/* Sort toolbar — URL-driven so a sorted page is
                linkable, bookmarkable, reload-safe. */}
            <div className="flex flex-wrap items-center justify-between gap-3 py-4 border-t border-b border-mist">
              <p className="m-0 text-[14px] text-bark/70">
                <strong className="font-semibold text-bark">
                  {sorted.length}
                </strong>{" "}
                {sorted.length === 1 ? "Produkt" : "Produkte"}
                {totalPages > 1 && (
                  <>
                    {" "}· Seite {page} von {totalPages}
                  </>
                )}
              </p>
              <nav
                aria-label="Sortieren"
                className="flex flex-wrap items-center gap-1"
              >
                <span className="text-[14px] text-bark/70 mr-2">
                  Sortieren:
                </span>
                <SortLink
                  label="Neueste zuerst"
                  href={categoryUrl(cat.slug, "neu", 1)}
                  active={sort === "neu"}
                />
                <SortLink
                  label="Preis aufsteigend"
                  href={categoryUrl(cat.slug, "preis-auf", 1)}
                  active={sort === "preis-auf"}
                />
                <SortLink
                  label="Preis absteigend"
                  href={categoryUrl(cat.slug, "preis-ab", 1)}
                  active={sort === "preis-ab"}
                />
              </nav>
            </div>

            <ul className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-10 list-none m-0 p-0">
              {pageCards.map((p) => (
                <li key={p.slug}>
                  <ProductCard product={p} />
                </li>
              ))}
              {/* Wunschstrauss CTA on every page. Deleting
                  category-browser.tsx took its "oder anrufen" CTA
                  with it; this tile carries the tel: link forward.
                  Hiding it on all but the last page meant a
                  paginated category had no "Nichts Passendes dabei?"
                  prompt visible, which was the whole point of the
                  original CTA. */}
              <li>
                <WunschTile />
              </li>
            </ul>

            {totalPages > 1 && (
              <Pagination
                slug={cat.slug}
                sort={sort}
                page={page}
                totalPages={totalPages}
              />
            )}
          </div>
        )}
      </main>
    </>
  );
}

function SortLink({
  label,
  href,
  active,
}: {
  label: string;
  href: string;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`h-10 px-3.5 rounded text-[14px] font-medium inline-flex items-center transition-colors ${
        active
          ? "bg-cream text-bark font-semibold"
          : "text-bark/70 hover:text-bark"
      }`}
    >
      {label}
    </Link>
  );
}

function Pagination({
  slug,
  sort,
  page,
  totalPages,
}: {
  slug: string;
  sort: SortKey;
  page: number;
  totalPages: number;
}) {
  // Window of 5 visible numbered links around `page`. Clamped to
  // the valid range so the first / last page always show numbers,
  // not gaps.
  const window = 2;
  const start = Math.max(1, Math.min(page - window, totalPages - 2 * window));
  const end = Math.min(totalPages, start + 2 * window);
  const visible: number[] = [];
  for (let p = start; p <= end; p += 1) visible.push(p);

  return (
    <nav
      aria-label="Seiten"
      className="flex items-center justify-center gap-1 flex-wrap"
    >
      {page > 1 ? (
        <Link
          href={categoryUrl(slug, sort, page - 1)}
          rel="prev"
          className="h-10 px-4 border border-mist text-[14px] font-medium text-bark hover:border-bark transition-colors inline-flex items-center"
        >
          ← Zurück
        </Link>
      ) : (
        <span
          aria-disabled="true"
          className="h-10 px-4 border border-mist/60 text-[14px] text-bark/40 inline-flex items-center cursor-not-allowed"
        >
          ← Zurück
        </span>
      )}

      {start > 1 && (
        <>
          <Link
            href={categoryUrl(slug, sort, 1)}
            className="h-10 min-w-10 px-3 border border-mist text-[14px] text-bark hover:border-bark inline-flex items-center justify-center tabular-nums"
          >
            1
          </Link>
          {start > 2 && (
            <span aria-hidden className="px-1 text-sage">
              …
            </span>
          )}
        </>
      )}

      {visible.map((p) => {
        const active = p === page;
        return (
          <Link
            key={p}
            href={categoryUrl(slug, sort, p)}
            aria-current={active ? "page" : undefined}
            className={`h-10 min-w-10 px-3 border text-[14px] inline-flex items-center justify-center tabular-nums transition-colors ${
              active
                ? "bg-bark border-bark text-ivory font-semibold"
                : "border-mist text-bark hover:border-bark"
            }`}
          >
            {p}
          </Link>
        );
      })}

      {end < totalPages && (
        <>
          {end < totalPages - 1 && (
            <span aria-hidden className="px-1 text-sage">
              …
            </span>
          )}
          <Link
            href={categoryUrl(slug, sort, totalPages)}
            className="h-10 min-w-10 px-3 border border-mist text-[14px] text-bark hover:border-bark inline-flex items-center justify-center tabular-nums"
          >
            {totalPages}
          </Link>
        </>
      )}

      {page < totalPages ? (
        <Link
          href={categoryUrl(slug, sort, page + 1)}
          rel="next"
          className="h-10 px-4 border border-mist text-[14px] font-medium text-bark hover:border-bark transition-colors inline-flex items-center"
        >
          Weiter →
        </Link>
      ) : (
        <span
          aria-disabled="true"
          className="h-10 px-4 border border-mist/60 text-[14px] text-bark/40 inline-flex items-center cursor-not-allowed"
        >
          Weiter →
        </span>
      )}
    </nav>
  );
}

function WunschTile() {
  return (
    <div className="flex flex-col justify-between gap-6 p-7 rounded bg-rose text-ivory h-full min-h-[360px]">
      <div className="flex flex-col gap-3.5">
        <span className="text-[12px] font-semibold tracking-[0.12em] uppercase opacity-85">
          Nach Wunsch
        </span>
        <span className="font-display text-[1.8rem] leading-[1.15] font-light">
          Nichts Passendes <em className="italic">dabei?</em>
        </span>
        <span className="text-[15px] leading-[1.6] opacity-95">
          Sagen Sie uns Anlass, Farben und Budget — wir binden Ihren Strauss
          von Hand.
        </span>
      </div>
      <div className="flex flex-col gap-2.5">
        <Link
          href="tel:+41565565609"
          className="inline-flex items-center justify-center h-12 rounded bg-ivory text-bark font-semibold text-[15px] hover:text-rose transition-colors"
        >
          Wunschstrauss anfragen
        </Link>
        <a
          href="tel:+41565565609"
          className="text-center text-[14px] text-ivory/95 underline hover:opacity-80"
        >
          oder anrufen: 056 556 56 09
        </a>
      </div>
    </div>
  );
}

function splitTitle(name: string): { titleMain: string; titleItalic: string | null } {
  const trimmed = name.trim();
  const words = trimmed.split(/\s+/);
  if (words.length < 2) return { titleMain: trimmed, titleItalic: null };

  for (const sep of [" für ", " mit ", " aus ", " zum ", " zur ", " & ", " und "]) {
    const idx = trimmed.lastIndexOf(sep);
    if (idx > 0 && idx < trimmed.length - 2) {
      return {
        titleMain: trimmed.slice(0, idx).trim(),
        titleItalic: trimmed.slice(idx).trim(),
      };
    }
  }

  // Fallback: emphasise the last word only.
  const last = words.pop() ?? "";
  return { titleMain: words.join(" "), titleItalic: last };
}

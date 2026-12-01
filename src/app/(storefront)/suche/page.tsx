import type { Metadata } from "next";
import Link from "next/link";
import { ProductCard } from "@/components/storefront/product-card";
import {
  MAX_QUERY_LENGTH,
  MIN_QUERY_LENGTH,
  normaliseQuery,
  searchStorefront,
} from "@/lib/search";

/**
 * /suche — storefront search landing.
 *
 * Dynamic: results depend on the `q` query-string and must not sit
 * in the ISR cache. `robots: noindex, follow` keeps the infinite
 * query-string space out of the index (also thin-content-safe).
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Suche · Magenta Blumen",
  description: "Produkte, Kategorien und Farben bei Magenta Blumen finden.",
  robots: { index: false, follow: true },
};

type PageProps = {
  searchParams: Promise<{ q?: string }>;
};

const SUGGESTED_CATEGORIES: { slug: string; label: string }[] = [
  { slug: "blumenstraeusse", label: "Blumensträusse" },
  { slug: "rosen", label: "Rosen" },
  { slug: "geburtstag", label: "Geburtstag" },
  { slug: "liebe", label: "Liebe & Romantik" },
  { slug: "trauer", label: "Trost & Trauer" },
  { slug: "gestecke", label: "Gestecke" },
];

export default async function SearchPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const rawQ = sp.q;
  const q = normaliseQuery(rawQ);

  const results = q
    ? await searchStorefront(q)
    : { query: "", tooShort: false, products: [], categories: [], colours: [] };

  const hasAnyResults =
    results.products.length > 0 ||
    results.categories.length > 0 ||
    results.colours.length > 0;

  return (
    <div className="max-w-7xl mx-auto px-4 lg:px-8 py-10 lg:py-14">
      <header className="mb-8">
        <p className="m-0 text-[12px] font-semibold tracking-[0.14em] uppercase text-sage">
          Suche
        </p>
        <h1 className="mt-1 font-display text-[clamp(1.8rem,3vw,2.6rem)] leading-[1.1] text-bark">
          {q ? <>Treffer für «{q}»</> : "Was suchen Sie?"}
        </h1>
      </header>

      <form
        role="search"
        action="/suche"
        method="get"
        className="flex flex-wrap gap-2 max-w-xl"
      >
        <label htmlFor="suche-q" className="sr-only">
          Suchbegriff
        </label>
        <input
          id="suche-q"
          type="search"
          name="q"
          defaultValue={q}
          maxLength={MAX_QUERY_LENGTH}
          minLength={MIN_QUERY_LENGTH}
          placeholder="Rose, Strauss, Hochzeit …"
          autoFocus
          className="flex-1 min-w-0 h-11 px-4 bg-ivory border border-mist rounded text-bark placeholder:text-sage/80 focus:outline-none focus:ring-2 focus:ring-rose/40 focus:border-rose"
        />
        <button
          type="submit"
          className="h-11 px-5 bg-rose text-ivory rounded font-semibold hover:bg-rose/90 transition-colors"
        >
          Suchen
        </button>
      </form>

      {q && results.tooShort && (
        <p className="mt-6 text-sage">
          Bitte geben Sie mindestens {MIN_QUERY_LENGTH} Zeichen ein.
        </p>
      )}

      {q && !results.tooShort && !hasAnyResults && (
        <section className="mt-10">
          <p className="font-display text-[1.4rem] text-bark leading-snug">
            Keine Treffer für «{q}».
          </p>
          <p className="mt-2 text-sage">
            Versuchen Sie es mit einem anderen Begriff oder springen Sie direkt
            in eine Kategorie:
          </p>
          <ul className="mt-5 flex flex-wrap gap-2">
            {SUGGESTED_CATEGORIES.map((cat) => (
              <li key={cat.slug}>
                <Link
                  href={`/kategorie/${cat.slug}`}
                  className="inline-flex items-center px-4 py-2 border border-mist rounded-full text-[13px] font-medium text-bark hover:text-rose hover:border-rose transition-colors"
                >
                  {cat.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {hasAnyResults && (
        <div className="mt-10 space-y-10">
          {results.categories.length > 0 && (
            <section aria-label="Passende Kategorien">
              <h2 className="text-[12px] font-semibold tracking-[0.14em] uppercase text-sage">
                Direkt zur Kategorie
              </h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {results.categories.map((cat) => (
                  <li key={cat.slug}>
                    <Link
                      href={`/kategorie/${cat.slug}`}
                      className="inline-flex items-center px-4 py-2 border border-mist rounded-full text-[14px] font-medium text-bark hover:text-rose hover:border-rose transition-colors"
                    >
                      {cat.nameDe}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {results.colours.length > 0 && (
            <section aria-label="Passende Farben">
              <h2 className="text-[12px] font-semibold tracking-[0.14em] uppercase text-sage">
                Nach Farbe
              </h2>
              <ul className="mt-3 flex flex-wrap gap-3">
                {results.colours.map((c) => (
                  <li key={c.value}>
                    <Link
                      href={`/farbe/${c.value}`}
                      className="inline-flex items-center gap-2 px-4 py-2 border border-mist rounded-full text-[14px] font-medium text-bark hover:text-rose hover:border-rose transition-colors"
                    >
                      <span
                        aria-hidden
                        className="block w-4 h-4 rounded-full"
                        style={{
                          background:
                            c.hex ??
                            "conic-gradient(from 0deg, #F2BFCB 0 25%, #F1C84B 0 50%, #8A5BA8 0 75%, #9E1B32 0)",
                          border: c.hex ? undefined : "1px solid #DCCFC2",
                        }}
                      />
                      {c.nameDe}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {results.products.length > 0 && (
            <section aria-label="Produkte">
              <h2 className="text-[12px] font-semibold tracking-[0.14em] uppercase text-sage">
                {results.products.length}{" "}
                {results.products.length === 1 ? "Produkt" : "Produkte"}
              </h2>
              <ul className="mt-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-10">
                {results.products.map((p) => (
                  <li key={p.slug}>
                    <ProductCard product={p} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {!q && (
        <section className="mt-10">
          <h2 className="text-[12px] font-semibold tracking-[0.14em] uppercase text-sage">
            Beliebte Kategorien
          </h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {SUGGESTED_CATEGORIES.map((cat) => (
              <li key={cat.slug}>
                <Link
                  href={`/kategorie/${cat.slug}`}
                  className="inline-flex items-center px-4 py-2 border border-mist rounded-full text-[13px] font-medium text-bark hover:text-rose hover:border-rose transition-colors"
                >
                  {cat.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

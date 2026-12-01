import Link from "next/link";
import type { Metadata } from "next";
import { Hero } from "@/components/storefront/hero";
import { TrustStrip } from "@/components/storefront/trust-strip";
import { OccasionTile } from "@/components/storefront/occasion-tile";
import { EditorialFeature } from "@/components/storefront/editorial-feature";
import { ProductCard } from "@/components/storefront/product-card";
import { DeliveryCheck } from "@/components/storefront/delivery-check";
import {
  getFeaturedProducts,
  getHomeOccasionCategories,
} from "@/lib/cached-storefront";

// ISR: page shell cached for 5 min, DB reads below also sit behind
// unstable_cache with the same TTL + tag invalidation. Admin edits call
// revalidateTag('products') so edits propagate inside the window. See
// src/lib/cached-storefront.ts.
export const revalidate = 300;

export const metadata: Metadata = {
  // Root layout has a default title / description; the home page can
  // stay with those (they describe the shop itself). No override.
  alternates: {
    canonical: "/",
  },
};

export default async function HomePage() {
  const [occasionRows, featured] = await Promise.all([
    getHomeOccasionCategories(),
    getFeaturedProducts(),
  ]);

  // The DB now drives occasion tiles via category.home_image_url +
  // home_sort_order (admin: Kategorien). Until Sandra sets any home
  // image, this returns [] and the section renders its header only.
  const occasionsInOrder = occasionRows.map((row) => ({
    slug: row.slug,
    nameDe: row.nameDe,
    imageUrl: row.homeImageUrl ?? "",
  }));

  // Featured heading swaps on whether anything is actually curated.
  // `featured.curated` is true iff at least one product has
  // is_featured = true; otherwise getFeaturedProducts fell back to
  // the newest-8. Task 27's whole point was not claiming curation
  // that didn't happen, so the heading tracks the state.
  const featuredEyebrow = featured.curated
    ? "Aktuell im Laden"
    : "Neu im Shop";
  const featuredHeadingMain = featured.curated
    ? "Die schönsten Blumen"
    : "Zuletzt";
  const featuredHeadingItalic = featured.curated
    ? "dieser Woche"
    : "hinzugekommen";

  return (
    <>
      <Hero />
      <TrustStrip />

      {/* -------- Delivery check band --------
          Client-side island so the cached home-page shell stays
          cached. See /api/plz for the hydration endpoint. Informs
          only — doesn't gate access to anything below. */}
      <section className="bg-ivory border-b border-mist py-8 lg:py-12">
        <div className="max-w-7xl mx-auto px-4 lg:px-6">
          <DeliveryCheck variant="home" />
        </div>
      </section>

      {/* -------- Featured products -------- */}
      <section className="max-w-7xl mx-auto px-4 lg:px-6 py-16 lg:py-24">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between mb-10 lg:mb-14 gap-6">
          <div>
            <p className="text-[0.68rem] tracking-[0.2em] uppercase text-sage font-medium mb-3">
              {featuredEyebrow}
            </p>
            <h2 className="font-display font-light text-bark text-[clamp(2rem,4vw,3.2rem)] leading-[1.1]">
              {featuredHeadingMain}<br />
              <em>{featuredHeadingItalic}</em>
            </h2>
          </div>
          <div className="flex gap-2 flex-wrap">
            {[
              { label: "Alle", href: "/kategorie/alle-anlaesse" },
              { label: "Blumensträusse", href: "/kategorie/blumenstraeusse" },
              { label: "Rosen", href: "/kategorie/rosen" },
              { label: "Zimmerpflanzen", href: "/kategorie/zimmerpflanzen" },
              { label: "Trockenblumen", href: "/kategorie/trockenblumen" },
            ].map((f) => (
              <Link
                key={f.label}
                href={f.href}
                className="px-5 py-2 text-[0.68rem] tracking-[0.12em] uppercase font-medium border border-mist text-bark hover:border-bark hover:bg-bark hover:text-ivory transition-colors"
              >
                {f.label}
              </Link>
            ))}
          </div>
        </div>

        {featured.products.length === 0 ? (
          // The catalogue itself is empty. Both the curated query and
          // the newest-fallback came back empty.
          <div className="border border-dashed border-mist p-12 text-center text-sage text-[0.85rem]">
            Noch keine Produkte im Shop. Stöbern Sie in den Kategorien oben.
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-10">
            {featured.products.map((p) => (
              <ProductCard key={p.slug} product={p} />
            ))}
          </div>
        )}
      </section>

      {/* -------- Occasion tiles --------
          Driven by category.home_image_url + home_sort_order. The
          section renders only when at least one category has a home
          image set; otherwise the home page skips it entirely so an
          empty grid never ships. */}
      {occasionsInOrder.length > 0 && (
        <section className="bg-cream py-16 lg:py-24">
          <div className="max-w-7xl mx-auto px-4 lg:px-6">
            <div className="text-center mb-10 lg:mb-14">
              <p className="text-[0.68rem] tracking-[0.2em] uppercase text-sage font-medium mb-3">
                Nach Anlass shoppen
              </p>
              <h2 className="font-display font-light text-bark text-[clamp(1.8rem,3.5vw,2.8rem)] leading-[1.1]">
                Blumen für jeden <em>besonderen Moment</em>
              </h2>
            </div>
            <div className="hidden lg:grid lg:grid-cols-4 gap-3">
              {occasionsInOrder.map((occ) => (
                <OccasionTile key={occ.slug} occasion={occ} />
              ))}
            </div>
            <div className="lg:hidden flex gap-3 overflow-x-auto pb-2" style={{ scrollSnapType: "x mandatory" }}>
              {occasionsInOrder.map((occ) => (
                <div key={occ.slug + "-m"} className="flex-shrink-0 w-40" style={{ scrollSnapAlign: "start" }}>
                  <OccasionTile occasion={occ} />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* -------- Editorial feature -------- */}
      <EditorialFeature />
    </>
  );
}

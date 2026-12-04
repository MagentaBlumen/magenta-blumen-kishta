import "server-only";
import { unstable_cache } from "next/cache";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  attribute,
  attributeValue,
  category,
  product,
  productAttributeValue,
  productCategory,
  productImage,
  productVariant,
} from "@/db/schema/catalogue";
import type { ProductCardData } from "@/components/storefront/product-card";

/**
 * Faceted catalogue loader for the occasion-pages filter sidebar.
 *
 * Returns everything the client-side filter needs in one round-trip:
 *   - products with their facet tags (anlass, saison, farbe, min price,
 *     verfügbar) embedded alongside the ProductCardData the grid needs
 *   - filter config (occasions, seasons, colours) read from the DB so
 *     the panel can't drift from the seed
 *
 * Cached for 5 minutes with the same tag set as cached-storefront so
 * admin product / category writes drop this entry too.
 */

export type FacetOption = {
  id: string;
  label: string;
  swatch?: string | null;
};

export type PriceBucket = {
  id: string;
  label: string;
  min?: number;
  max?: number;
};

export type FacetConfig = {
  occasions: FacetOption[]; // kind=occasion, is_seasonal=false, orderable, excl. alle-anlaesse
  seasons: FacetOption[]; // kind=occasion, is_seasonal=true
  colours: FacetOption[]; // attribute.key=colour
  priceBuckets: PriceBucket[];
};

export type ProductWithFacets = ProductCardData & {
  anlass: string[]; // occasion-category slugs
  saison: string[]; // seasonal-category slugs
  farbe: string[]; // attribute_value.value for colour
  preis: number | null; // cheapest available variant price, null for enquiry / no variants
  verfuegbar: boolean; // product.isAvailable
};

/**
 * Hardcoded price buckets. No real pricing data yet; swap for a
 * settings-table read once the owner decides the splits.
 */
const PRICE_BUCKETS: PriceBucket[] = [
  { id: "bis-50", label: "Bis CHF 50", max: 50 },
  { id: "50-80", label: "CHF 50–80", min: 50, max: 80 },
  { id: "80-120", label: "CHF 80–120", min: 80, max: 120 },
  { id: "ab-120", label: "Über CHF 120", min: 120 },
];

export function getPriceBuckets(): PriceBucket[] {
  return PRICE_BUCKETS;
}

export const getFacetConfig = unstable_cache(
  async (): Promise<FacetConfig> => {
    const [occasionRows, colourRows] = await Promise.all([
      db
        .select({
          slug: category.slug,
          nameDe: category.nameDe,
          isSeasonal: category.isSeasonal,
          sortOrder: category.sortOrder,
        })
        .from(category)
        .where(
          and(
            eq(category.kind, "occasion"),
            eq(category.isOrderableOnline, true),
          ),
        )
        .orderBy(asc(category.sortOrder), asc(category.nameDe)),
      db
        .select({
          value: attributeValue.value,
          nameDe: attributeValue.nameDe,
          hex: attributeValue.hex,
          sortOrder: attributeValue.sortOrder,
        })
        .from(attributeValue)
        .innerJoin(attribute, eq(attribute.id, attributeValue.attributeId))
        .where(eq(attribute.key, "colour"))
        .orderBy(asc(attributeValue.sortOrder)),
    ]);

    // "alle-anlaesse" is the index category — not a filter option.
    const filteredOccasions = occasionRows.filter(
      (c) => c.slug !== "alle-anlaesse",
    );

    return {
      occasions: filteredOccasions
        .filter((c) => !c.isSeasonal)
        .map((c) => ({ id: c.slug, label: c.nameDe })),
      seasons: filteredOccasions
        .filter((c) => c.isSeasonal)
        .map((c) => ({ id: c.slug, label: c.nameDe })),
      colours: colourRows.map((c) => ({
        id: c.value,
        label: c.nameDe,
        swatch: c.hex, // null for "bunt" — the component renders a gradient
      })),
      priceBuckets: PRICE_BUCKETS,
    };
  },
  ["catalogue:facet-config"],
  { revalidate: 300, tags: ["categories", "products"] },
);

/**
 * Products in an occasion category + their facets. When slug is
 * "alle-anlaesse" we return every orderable product tagged with any
 * occasion category (which is every online-orderable product today,
 * since every product is in at least one occasion category per the
 * seed). Admin edits may change that.
 */
export function getProductsWithFacetsForOccasion(categorySlug: string) {
  return unstable_cache(
    async (): Promise<ProductWithFacets[]> => {
      // Two paths: alle-anlaesse pulls every product with at least one
      // occasion-kind category membership; a specific slug pulls just
      // that one. Either way we load the full row set and enrich.
      const baseRows =
        categorySlug === "alle-anlaesse"
          ? await db
              .selectDistinct({
                id: product.id,
                slug: product.slug,
                nameDe: product.nameDe,
                pricingMode: product.pricingMode,
                isAvailable: product.isAvailable,
                createdAt: product.createdAt,
              })
              .from(product)
              .innerJoin(
                productCategory,
                eq(productCategory.productId, product.id),
              )
              .innerJoin(category, eq(category.id, productCategory.categoryId))
              .where(
                and(
                  eq(category.kind, "occasion"),
                  eq(product.isArchived, false),
                  eq(product.isOnlineOrderable, true),
                ),
              )
          : await db
              .select({
                id: product.id,
                slug: product.slug,
                nameDe: product.nameDe,
                pricingMode: product.pricingMode,
                isAvailable: product.isAvailable,
                createdAt: product.createdAt,
              })
              .from(product)
              .innerJoin(
                productCategory,
                eq(productCategory.productId, product.id),
              )
              .innerJoin(category, eq(category.id, productCategory.categoryId))
              .where(
                and(
                  eq(category.slug, categorySlug),
                  eq(product.isArchived, false),
                  eq(product.isOnlineOrderable, true),
                ),
              );

      if (baseRows.length === 0) return [];
      const ids = baseRows.map((p) => p.id);

      const [images, variants, catJoins, colourJoins] = await Promise.all([
        db
          .select({
            productId: productImage.productId,
            url: productImage.url,
            altDe: productImage.altDe,
            sortOrder: productImage.sortOrder,
          })
          .from(productImage)
          .where(inArray(productImage.productId, ids))
          .orderBy(asc(productImage.sortOrder), asc(productImage.id)),
        db
          .select({
            productId: productVariant.productId,
            priceGross: productVariant.priceGross,
            isAvailable: productVariant.isAvailable,
          })
          .from(productVariant)
          .where(inArray(productVariant.productId, ids))
          .orderBy(asc(productVariant.sortOrder), asc(productVariant.id)),
        db
          .select({
            productId: productCategory.productId,
            slug: category.slug,
            kind: category.kind,
            isSeasonal: category.isSeasonal,
          })
          .from(productCategory)
          .innerJoin(category, eq(category.id, productCategory.categoryId))
          .where(inArray(productCategory.productId, ids)),
        db
          .select({
            productId: productAttributeValue.productId,
            value: attributeValue.value,
          })
          .from(productAttributeValue)
          .innerJoin(
            attributeValue,
            eq(attributeValue.id, productAttributeValue.attributeValueId),
          )
          .innerJoin(attribute, eq(attribute.id, attributeValue.attributeId))
          .where(
            and(
              inArray(productAttributeValue.productId, ids),
              eq(attribute.key, "colour"),
            ),
          ),
      ]);

      const firstImageFor = new Map<number, (typeof images)[number]>();
      for (const img of images) {
        if (!firstImageFor.has(img.productId))
          firstImageFor.set(img.productId, img);
      }

      // Cheapest AVAILABLE variant price per product; null if none.
      // We also expose variantPrices so ProductCard's own label logic
      // (Preis auf Anfrage vs CHF X ab) keeps working unchanged.
      const variantPricesFor = new Map<number, string[]>();
      const minPriceFor = new Map<number, number | null>();
      for (const v of variants) {
        if (!v.isAvailable) continue;
        const arr = variantPricesFor.get(v.productId) ?? [];
        arr.push(v.priceGross);
        variantPricesFor.set(v.productId, arr);
        const n = Number(v.priceGross);
        if (Number.isFinite(n)) {
          const current = minPriceFor.get(v.productId);
          if (current == null || n < current) minPriceFor.set(v.productId, n);
        }
      }

      const anlassFor = new Map<number, Set<string>>();
      const saisonFor = new Map<number, Set<string>>();
      for (const cj of catJoins) {
        if (cj.kind !== "occasion") continue;
        const bucket = cj.isSeasonal ? saisonFor : anlassFor;
        const set = bucket.get(cj.productId) ?? new Set<string>();
        // "alle-anlaesse" is a wrapper category; keep it out of
        // per-product tags so unticking it from the filter can't
        // happen (it isn't a filter option in the first place).
        if (cj.slug !== "alle-anlaesse") set.add(cj.slug);
        bucket.set(cj.productId, set);
      }

      const farbeFor = new Map<number, Set<string>>();
      for (const cv of colourJoins) {
        const set = farbeFor.get(cv.productId) ?? new Set<string>();
        set.add(cv.value);
        farbeFor.set(cv.productId, set);
      }

      return baseRows.map((p) => {
        const img = firstImageFor.get(p.id);
        return {
          slug: p.slug,
          nameDe: p.nameDe,
          pricingMode: p.pricingMode,
          isAvailable: p.isAvailable,
          imageUrl: img?.url ?? null,
          imageAlt: img?.altDe ?? null,
          variantPrices: variantPricesFor.get(p.id) ?? [],
          createdAt: p.createdAt,
          anlass: Array.from(anlassFor.get(p.id) ?? []),
          saison: Array.from(saisonFor.get(p.id) ?? []),
          farbe: Array.from(farbeFor.get(p.id) ?? []),
          preis: minPriceFor.get(p.id) ?? null,
          verfuegbar: p.isAvailable,
        } satisfies ProductWithFacets;
      });
    },
    ["catalogue:occasion-products", categorySlug],
    { revalidate: 300, tags: ["products", `category:${categorySlug}`] },
  )();
}

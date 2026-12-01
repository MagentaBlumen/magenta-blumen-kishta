import "server-only";
import { unstable_cache } from "next/cache";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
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
 * Cached storefront queries.
 *
 * Pages use `revalidate = 300` (ISR) — rendered shell lives in the cache
 * for 5 min, queries below also sit in `unstable_cache` with the same
 * TTL and the same tag set, so a fresh prerender touches Postgres once
 * per window per key.
 *
 * Cache tags let admin write actions bust exactly the right entries:
 *
 *   admin creates/edits product X in categories A, B ->
 *     revalidateTag('products')          - drops home + any list page
 *     revalidateTag(`product:${X.slug}`) - drops that product's detail
 *     revalidateTag(`category:A`)        - drops category A grid
 *     revalidateTag(`category:B`)        - drops category B grid
 *
 * All in src/app/(admin)/admin/produkte/actions.ts.
 *
 * Build-time degradation: the Docker build runs `next build` without a
 * live Postgres. If a query fails during the production build phase we
 * return empty data so prerender succeeds; the first real request at
 * runtime misses the cache and populates it against the real DB.
 */

const REVALIDATE_SECONDS = 300;

function isProductionBuild(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}

export async function tolerateBuildFailure<T>(
  fn: () => Promise<T>,
  fallback: T,
  label: string,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isProductionBuild()) {
      console.warn(
        `[cached-storefront] ${label} failed during build, returning empty — the first runtime request will refill the cache`,
        err instanceof Error ? err.message : String(err),
      );
      return fallback;
    }
    throw err;
  }
}

// ---------- Featured products (home page) ----------

/**
 * Two-mode return:
 *   - `curated: true`  -> at least one product has `is_featured = true`,
 *     ordered by `featured_sort_order`. The heading can honestly claim
 *     curation.
 *   - `curated: false` -> nobody flagged anything yet. We fall back to
 *     the eight newest published products so the home page never shows
 *     an empty grid on a populated catalogue. The heading MUST switch
 *     in this case — see src/app/(storefront)/page.tsx. Lying about
 *     curation is what made task 27 necessary in the first place.
 *
 * `products` is empty in both branches only when the catalogue itself
 * is empty; the home page's empty-state copy still applies then.
 */
export type FeaturedProducts = {
  curated: boolean;
  products: ProductCardData[];
};

export const getFeaturedProducts = unstable_cache(
  async (): Promise<FeaturedProducts> =>
    tolerateBuildFailure(
      async () => {
        const curatedRows = await db
          .select({
            id: product.id,
            slug: product.slug,
            nameDe: product.nameDe,
            pricingMode: product.pricingMode,
            isAvailable: product.isAvailable,
          })
          .from(product)
          .where(
            and(
              eq(product.isFeatured, true),
              eq(product.isArchived, false),
              eq(product.isOnlineOrderable, true),
            ),
          )
          .orderBy(asc(product.featuredSortOrder), asc(product.nameDe))
          .limit(8);

        if (curatedRows.length > 0) {
          return {
            curated: true,
            products: await enrichProducts(curatedRows),
          };
        }

        const newestRows = await db
          .select({
            id: product.id,
            slug: product.slug,
            nameDe: product.nameDe,
            pricingMode: product.pricingMode,
            isAvailable: product.isAvailable,
          })
          .from(product)
          .where(
            and(
              eq(product.isArchived, false),
              eq(product.isOnlineOrderable, true),
            ),
          )
          .orderBy(desc(product.createdAt))
          .limit(8);

        return {
          curated: false,
          products: await enrichProducts(newestRows),
        };
      },
      { curated: false, products: [] },
      "getFeaturedProducts",
    ),
  ["storefront:featured"],
  { revalidate: REVALIDATE_SECONDS, tags: ["products"] },
);

// ---------- Home page occasion tiles ----------

/**
 * Categories flagged for the home-page occasion grid. `home_image_url`
 * acts as the eligibility gate - NULL means "not featured on home" -
 * and `home_sort_order` sets the display order. Up to four tiles.
 *
 * Returns an empty array until Sandra sets at least one home image in
 * the admin; the home page falls back to a plain-text "Nach Anlass"
 * section header in that case.
 */
export const getHomeOccasionCategories = unstable_cache(
  async () =>
    tolerateBuildFailure(
      () =>
        db
          .select({
            id: category.id,
            slug: category.slug,
            nameDe: category.nameDe,
            homeImageUrl: category.homeImageUrl,
          })
          .from(category)
          .where(
            and(
              eq(category.isOrderableOnline, true),
              isNotNull(category.homeImageUrl),
            ),
          )
          .orderBy(asc(category.homeSortOrder), asc(category.nameDe))
          .limit(4),
      [],
      "getHomeOccasionCategories",
    ),
  ["storefront:home-occasions"],
  { revalidate: REVALIDATE_SECONDS, tags: ["categories"] },
);

// ---------- Category page ----------

/**
 * All categories of a given kind, sorted. Used for the occasion-chip
 * row on category browse pages.
 */
export const getCategoriesByKind = unstable_cache(
  async (kind: "range" | "occasion") =>
    tolerateBuildFailure(
      () =>
        db
          .select({
            id: category.id,
            slug: category.slug,
            nameDe: category.nameDe,
          })
          .from(category)
          .where(eq(category.kind, kind))
          .orderBy(asc(category.sortOrder), asc(category.nameDe)),
      [],
      "getCategoriesByKind",
    ),
  ["storefront:categories-by-kind"],
  { revalidate: 300, tags: ["categories"] },
);

export function getCategoryBySlug(slug: string) {
  return unstable_cache(
    async () =>
      tolerateBuildFailure(
        async () => {
          const [row] = await db
            .select()
            .from(category)
            .where(eq(category.slug, slug))
            .limit(1);
          return row ?? null;
        },
        null,
        `getCategoryBySlug(${slug})`,
      ),
    ["storefront:category-by-slug", slug],
    { revalidate: REVALIDATE_SECONDS, tags: [`category:${slug}`, "categories"] },
  )();
}

export function getProductsInCategory(categoryId: number, categorySlug: string) {
  return unstable_cache(
    async (): Promise<ProductCardData[]> =>
      tolerateBuildFailure(
        async () => {
          const rows = await db
            .select({
              id: product.id,
              slug: product.slug,
              nameDe: product.nameDe,
              pricingMode: product.pricingMode,
              isAvailable: product.isAvailable,
              createdAt: product.createdAt,
            })
            .from(product)
            .innerJoin(productCategory, eq(productCategory.productId, product.id))
            .where(
              and(
                eq(productCategory.categoryId, categoryId),
                eq(product.isArchived, false),
                eq(product.isOnlineOrderable, true),
              ),
            )
            .orderBy(asc(product.sortOrder), asc(product.nameDe));
          return enrichProducts(rows);
        },
        [],
        `getProductsInCategory(${categorySlug})`,
      ),
    ["storefront:products-in-category", String(categoryId)],
    {
      revalidate: REVALIDATE_SECONDS,
      // Tagged by BOTH the category and 'products' so any product write
      // busts every category grid it might appear in.
      tags: [`category:${categorySlug}`, "products"],
    },
  )();
}

// ---------- Product detail page ----------

export function getProductBySlug(slug: string) {
  return unstable_cache(
    async () =>
      tolerateBuildFailure(
        async () => {
          const [row] = await db
            .select()
            .from(product)
            .where(and(eq(product.slug, slug), eq(product.isArchived, false)))
            .limit(1);
          return row ?? null;
        },
        null,
        `getProductBySlug(${slug})`,
      ),
    ["storefront:product-by-slug", slug],
    { revalidate: REVALIDATE_SECONDS, tags: [`product:${slug}`, "products"] },
  )();
}

export function getProductDetailBundle(productId: number, productSlug: string) {
  return unstable_cache(
    async () => {
      const [variants, images, colours, categories] = await Promise.all([
        db
          .select()
          .from(productVariant)
          .where(eq(productVariant.productId, productId))
          .orderBy(asc(productVariant.sortOrder), asc(productVariant.id)),
        db
          .select()
          .from(productImage)
          .where(eq(productImage.productId, productId))
          .orderBy(asc(productImage.sortOrder), asc(productImage.id)),
        db
          .select({
            value: attributeValue.value,
            nameDe: attributeValue.nameDe,
            hex: attributeValue.hex,
          })
          .from(productAttributeValue)
          .innerJoin(
            attributeValue,
            eq(attributeValue.id, productAttributeValue.attributeValueId),
          )
          .innerJoin(attribute, eq(attribute.id, attributeValue.attributeId))
          .where(
            and(
              eq(productAttributeValue.productId, productId),
              eq(attribute.key, "colour"),
            ),
          ),
        db
          .select({
            slug: category.slug,
            nameDe: category.nameDe,
            kind: category.kind,
          })
          .from(category)
          .innerJoin(
            productCategory,
            eq(productCategory.categoryId, category.id),
          )
          .where(eq(productCategory.productId, productId)),
      ]);
      return { variants, images, colours, categories };
    },
    ["storefront:product-detail", String(productId)],
    { revalidate: REVALIDATE_SECONDS, tags: [`product:${productSlug}`, "products"] },
  )();
}

// ---------- Colour facet page (/farbe/[slug]) ----------

export function getColourBySlug(slug: string) {
  return unstable_cache(
    async () =>
      tolerateBuildFailure(
        async () => {
          const [row] = await db
            .select({
              id: attributeValue.id,
              value: attributeValue.value,
              nameDe: attributeValue.nameDe,
              hex: attributeValue.hex,
            })
            .from(attributeValue)
            .innerJoin(attribute, eq(attribute.id, attributeValue.attributeId))
            .where(
              and(eq(attribute.key, "colour"), eq(attributeValue.value, slug)),
            )
            .limit(1);
          return row ?? null;
        },
        null,
        `getColourBySlug(${slug})`,
      ),
    ["storefront:colour-by-slug", slug],
    { revalidate: REVALIDATE_SECONDS, tags: ["categories"] },
  )();
}

export function getProductsInColour(colourId: number) {
  return unstable_cache(
    async (): Promise<ProductCardData[]> =>
      tolerateBuildFailure(
        async () => {
          const rows = await db
            .select({
              id: product.id,
              slug: product.slug,
              nameDe: product.nameDe,
              pricingMode: product.pricingMode,
              isAvailable: product.isAvailable,
            })
            .from(product)
            .innerJoin(
              productAttributeValue,
              eq(productAttributeValue.productId, product.id),
            )
            .where(
              and(
                eq(productAttributeValue.attributeValueId, colourId),
                eq(product.isArchived, false),
                eq(product.isOnlineOrderable, true),
              ),
            )
            .orderBy(asc(product.sortOrder), asc(product.nameDe));
          return enrichProducts(rows);
        },
        [],
        `getProductsInColour(${colourId})`,
      ),
    ["storefront:products-in-colour", String(colourId)],
    { revalidate: REVALIDATE_SECONDS, tags: ["products"] },
  )();
}

// ---------- Sitemap: all products + categories ----------

export const getAllProductsForSitemap = unstable_cache(
  async () =>
    tolerateBuildFailure(
      () =>
        db
          .select({
            slug: product.slug,
            updatedAt: product.updatedAt,
          })
          .from(product)
          .where(
            and(
              eq(product.isArchived, false),
              eq(product.isOnlineOrderable, true),
            ),
          ),
      [],
      "getAllProductsForSitemap",
    ),
  ["storefront:sitemap-products"],
  { revalidate: REVALIDATE_SECONDS, tags: ["products"] },
);

export const getAllCategoriesForSitemap = unstable_cache(
  async () =>
    tolerateBuildFailure(
      () =>
        db
          .select({
            slug: category.slug,
          })
          .from(category)
          .where(eq(category.isOrderableOnline, true)),
      [],
      "getAllCategoriesForSitemap",
    ),
  ["storefront:sitemap-categories"],
  { revalidate: REVALIDATE_SECONDS, tags: ["categories"] },
);

// ---------- Shared enrichment (image + variant prices) ----------

export async function enrichProducts(
  products: Array<{
    id: number;
    slug: string;
    nameDe: string;
    pricingMode: "variant" | "per_unit" | "enquiry";
    isAvailable: boolean;
    /** Optional: when present, passed through to ProductCardData so
     *  the category page can offer `?sort=neu`. The product-card UI
     *  itself ignores the field. */
    createdAt?: Date;
  }>,
): Promise<ProductCardData[]> {
  if (products.length === 0) return [];
  const ids = products.map((p) => p.id);

  const [images, variants] = await Promise.all([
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
  ]);

  const firstImageFor = new Map<number, (typeof images)[number]>();
  for (const img of images) {
    if (!firstImageFor.has(img.productId)) firstImageFor.set(img.productId, img);
  }
  const variantsFor = new Map<number, string[]>();
  for (const v of variants) {
    if (!v.isAvailable) continue;
    const arr = variantsFor.get(v.productId) ?? [];
    arr.push(v.priceGross);
    variantsFor.set(v.productId, arr);
  }

  return products.map((p) => {
    const img = firstImageFor.get(p.id);
    return {
      slug: p.slug,
      nameDe: p.nameDe,
      pricingMode: p.pricingMode,
      isAvailable: p.isAvailable,
      imageUrl: img?.url ?? null,
      imageAlt: img?.altDe ?? null,
      variantPrices: variantsFor.get(p.id) ?? [],
      createdAt: p.createdAt,
    };
  });
}

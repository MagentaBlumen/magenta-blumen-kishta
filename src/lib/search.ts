import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  attribute,
  attributeValue,
  category,
  product,
} from "@/db/schema/catalogue";
import { enrichProducts } from "@/lib/cached-storefront";
import type { ProductCardData } from "@/components/storefront/product-card";

/**
 * Storefront search. Three sources unioned by relevance:
 *   - product.name_de         -> product grid
 *   - category.name_de        -> "Direkt zur Kategorie" row
 *   - attribute_value.name_de -> "Farbe" chip (colour facet)
 *
 * Why ILIKE + unaccent instead of tsvector: the catalogue is <~100
 * products, so seq-scan cost is invisible. Substring match catches
 * German compounds for free (query "strauss" hits "Rosenstrauss"),
 * which an FTS stemmer would miss without a decompounding dict. The
 * `unaccent` extension (drizzle/0002_search_unaccent.sql) folds
 * diacritics so "strausse" finds "Sträusse".
 *
 * NOT cacheable: results are keyed on a free-text query. The /suche
 * page sets `dynamic = 'force-dynamic'` and this module is called
 * fresh per request.
 */

export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 60;
export const MAX_PRODUCT_RESULTS = 48;
export const MAX_CATEGORY_RESULTS = 5;
export const MAX_COLOUR_RESULTS = 5;

export type CategoryHit = { slug: string; nameDe: string };
export type ColourHit = {
  value: string;
  nameDe: string;
  hex: string | null;
};

export type SearchResults = {
  query: string;
  tooShort: boolean;
  products: ProductCardData[];
  categories: CategoryHit[];
  colours: ColourHit[];
};

const EMPTY: Omit<SearchResults, "query" | "tooShort"> = {
  products: [],
  categories: [],
  colours: [],
};

export function normaliseQuery(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw.trim().slice(0, MAX_QUERY_LENGTH);
}

/**
 * Escape LIKE/ILIKE wildcards in user input so a query of "50%"
 * matches the literal "%" and not every row. Backslash first, then
 * the two SQL wildcards.
 */
function escapeLike(input: string): string {
  return input.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export async function searchStorefront(rawQuery: string): Promise<SearchResults> {
  const query = normaliseQuery(rawQuery);
  if (query.length < MIN_QUERY_LENGTH) {
    return { query, tooShort: query.length > 0, ...EMPTY };
  }

  const pattern = `%${escapeLike(query)}%`;

  const [productRows, categoryRows, colourRows] = await Promise.all([
    db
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
          sql`unaccent(${product.nameDe}) ilike unaccent(${pattern})`,
        ),
      )
      .orderBy(asc(product.sortOrder), asc(product.nameDe))
      .limit(MAX_PRODUCT_RESULTS),
    db
      .select({
        slug: category.slug,
        nameDe: category.nameDe,
      })
      .from(category)
      .where(
        and(
          eq(category.isOrderableOnline, true),
          sql`unaccent(${category.nameDe}) ilike unaccent(${pattern})`,
        ),
      )
      .orderBy(asc(category.sortOrder), asc(category.nameDe))
      .limit(MAX_CATEGORY_RESULTS),
    db
      .select({
        value: attributeValue.value,
        nameDe: attributeValue.nameDe,
        hex: attributeValue.hex,
      })
      .from(attributeValue)
      .innerJoin(attribute, eq(attribute.id, attributeValue.attributeId))
      .where(
        and(
          eq(attribute.key, "colour"),
          sql`unaccent(${attributeValue.nameDe}) ilike unaccent(${pattern})`,
        ),
      )
      .orderBy(asc(attributeValue.sortOrder))
      .limit(MAX_COLOUR_RESULTS),
  ]);

  const products = await enrichProducts(productRows);

  return {
    query,
    tooShort: false,
    products,
    categories: categoryRows,
    colours: colourRows,
  };
}

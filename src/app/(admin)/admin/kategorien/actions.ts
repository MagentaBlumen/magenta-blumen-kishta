"use server";

import { revalidatePath, updateTag } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { category } from "@/db/schema/catalogue";
import { requireAdmin } from "@/lib/admin/require-admin";
import {
  isSupportedImageType,
  processImage,
  randomKeySegment,
} from "@/lib/images";
import { deleteObjects, keyFromPublicUrl, uploadObject } from "@/lib/r2";

/**
 * Admin actions for home-page curation of categories.
 *
 * Only two fields are editable here:
 *   - `category.home_image_url`  — upload / clear
 *   - `category.home_sort_order` — number input
 *
 * All other category fields (slug, name, kind, isSeasonal, …) are
 * seeded and not editable by Sandra today. Add dedicated actions
 * only if that changes.
 */

async function loadCategoryOrThrow(categoryId: number) {
  const [row] = await db
    .select({
      id: category.id,
      slug: category.slug,
      homeImageUrl: category.homeImageUrl,
    })
    .from(category)
    .where(eq(category.id, categoryId))
    .limit(1);
  if (!row) throw new Error(`Kategorie ${categoryId} existiert nicht`);
  return row;
}

async function bustHomeAndCategory(slug: string) {
  updateTag("categories");
  updateTag(`category:${slug}`);
  revalidatePath("/");
  revalidatePath(`/kategorie/${slug}`);
  revalidatePath("/admin/kategorien");
}

export async function uploadCategoryHomeImage(
  categoryId: number,
  formData: FormData,
): Promise<void> {
  await requireAdmin();

  const file = formData.get("file");
  if (!(file instanceof File)) throw new Error("Keine Datei erhalten");
  if (file.size === 0) throw new Error("Datei ist leer");
  if (file.size > 20 * 1024 * 1024) {
    throw new Error("Datei ist grösser als 20 MB");
  }
  if (!isSupportedImageType(file.type)) {
    throw new Error(`Nicht unterstützter Dateityp: ${file.type}`);
  }

  const cat = await loadCategoryOrThrow(categoryId);

  const source = Buffer.from(await file.arrayBuffer());
  const processed = await processImage(source);

  // Object key layout: categories/<slug>/<seg>-large.jpg + matching thumb.
  // The random segment guarantees cache-busting on replace: new upload =
  // new URL. Old object is deleted below (fire-and-forget).
  const seg = randomKeySegment();
  const largeKey = `categories/${cat.slug}/${seg}-large.jpg`;
  const thumbKey = `categories/${cat.slug}/${seg}-thumb.webp`;

  const [largeUrl] = await Promise.all([
    uploadObject(largeKey, processed.large, "image/jpeg"),
    uploadObject(thumbKey, processed.thumb, "image/webp"),
  ]);

  // Capture the old URL so we can delete its R2 objects after the DB
  // write succeeds. Doing it in this order means a failed delete just
  // orphans bytes, which a janitor sweep (future work) can collect.
  const oldUrl = cat.homeImageUrl;

  await db
    .update(category)
    .set({ homeImageUrl: largeUrl })
    .where(eq(category.id, categoryId));

  if (oldUrl) {
    const oldLargeKey = keyFromPublicUrl(oldUrl);
    if (oldLargeKey) {
      const oldThumbKey = oldLargeKey.replace(/-large\.jpg$/, "-thumb.webp");
      try {
        await deleteObjects([oldLargeKey, oldThumbKey]);
      } catch (err) {
        console.warn(
          `[kategorien] R2 delete of old home image failed for ${oldLargeKey}`,
          err,
        );
      }
    }
  }

  await bustHomeAndCategory(cat.slug);
}

export async function clearCategoryHomeImage(categoryId: number): Promise<void> {
  await requireAdmin();

  const cat = await loadCategoryOrThrow(categoryId);
  if (!cat.homeImageUrl) return; // idempotent

  await db
    .update(category)
    .set({ homeImageUrl: null })
    .where(eq(category.id, categoryId));

  const oldLargeKey = keyFromPublicUrl(cat.homeImageUrl);
  if (oldLargeKey) {
    const oldThumbKey = oldLargeKey.replace(/-large\.jpg$/, "-thumb.webp");
    try {
      await deleteObjects([oldLargeKey, oldThumbKey]);
    } catch (err) {
      console.warn(
        `[kategorien] R2 delete on clear failed for ${oldLargeKey}`,
        err,
      );
    }
  }

  await bustHomeAndCategory(cat.slug);
}

export async function setCategoryHomeSortOrder(
  categoryId: number,
  rawValue: number | string,
): Promise<void> {
  await requireAdmin();

  const n = Number(rawValue);
  if (!Number.isInteger(n)) throw new Error("Sortierung muss eine Ganzzahl sein");

  const cat = await loadCategoryOrThrow(categoryId);

  await db
    .update(category)
    .set({ homeSortOrder: n })
    .where(eq(category.id, categoryId));

  await bustHomeAndCategory(cat.slug);
}

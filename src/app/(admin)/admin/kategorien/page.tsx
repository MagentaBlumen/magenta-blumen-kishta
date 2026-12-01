import { asc } from "drizzle-orm";
import { db } from "@/db/client";
import { category } from "@/db/schema/catalogue";
import { CategoryHomeRow } from "./_components/category-home-row";

export const dynamic = "force-dynamic";

/**
 * /admin/kategorien — home-page curation surface.
 *
 * Only home-tile fields are editable here: `home_image_url` (upload /
 * clear) and `home_sort_order`. Slug, name and kind are seed-managed
 * today.
 *
 * Driven by schema columns from the task 27 migration
 * (`drizzle/0003_fair_hulk.sql`). The home page reads categories where
 * `home_image_url IS NOT NULL ORDER BY home_sort_order` and shows the
 * top four. Categories without a home image simply don't appear.
 */
export default async function KategorienPage() {
  const rows = await db
    .select({
      id: category.id,
      slug: category.slug,
      nameDe: category.nameDe,
      kind: category.kind,
      homeImageUrl: category.homeImageUrl,
      homeSortOrder: category.homeSortOrder,
    })
    .from(category)
    .orderBy(
      asc(category.kind),
      asc(category.homeSortOrder),
      asc(category.nameDe),
    );

  const featuredCount = rows.filter((r) => r.homeImageUrl).length;

  return (
    <div className="adm-wrap adm-wrap--narrow">
      <div className="adm-head adm-head--solo">
        <div>
          <h1>Kategorien</h1>
          <p>
            Startseiten-Kacheln. Bild hinzufügen = Kachel erscheint auf «/».
            Bild entfernen = Kachel verschwindet.{" "}
            {featuredCount > 0
              ? `${featuredCount} ausgewählt, Anzeige der ersten vier.`
              : "Noch keine Kachel ausgewählt."}
          </p>
        </div>
      </div>

      <section className="set-group" aria-label="Kategorien">
        <ul
          style={{
            display: "grid",
            gap: "0.75rem",
            padding: 0,
            margin: 0,
            listStyle: "none",
          }}
        >
          {rows.map((cat) => (
            <li key={cat.id}>
              <CategoryHomeRow
                categoryId={cat.id}
                slug={cat.slug}
                nameDe={cat.nameDe}
                kind={cat.kind}
                homeImageUrl={cat.homeImageUrl}
                homeSortOrder={cat.homeSortOrder}
              />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

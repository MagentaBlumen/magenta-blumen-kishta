-- Data migration: restore the home-page occasion tiles that existed
-- before 0003.
--
-- Pre-0003, src/app/(storefront)/page.tsx hardcoded four tiles with a
-- slug list + image map. 0003 moved the gate into the DB (category.
-- home_image_url IS NOT NULL ORDER BY home_sort_order), so the moment
-- 0003 applies in production the home page loses all four tiles —
-- the categories exist from the September seed (01-base.sql) but
-- their new home_image_url is NULL.
--
-- Same slugs, paths and sort orders as the backfill UPDATEs now in
-- drizzle/seed/01-base.sql. The seed covers fresh dev databases;
-- this migration covers production, which applies migrations but not
-- seeds.
--
-- Guard: `AND home_image_url IS NULL` makes this idempotent (safe to
-- re-run) AND makes it refuse to overwrite an image uploaded through
-- /admin/kategorien. If Sandra has already curated the home page by
-- the time this migration ships, her choices stand.
UPDATE category SET home_image_url = '/images/birthday.jpg',    home_sort_order = 1 WHERE slug = 'geburtstag' AND home_image_url IS NULL;
UPDATE category SET home_image_url = '/images/valentines.jpeg', home_sort_order = 2 WHERE slug = 'liebe'      AND home_image_url IS NULL;
UPDATE category SET home_image_url = '/images/danke.jpg',       home_sort_order = 3 WHERE slug = 'danke'      AND home_image_url IS NULL;
UPDATE category SET home_image_url = '/images/funeral.jpg',     home_sort_order = 4 WHERE slug = 'trauer'     AND home_image_url IS NULL;

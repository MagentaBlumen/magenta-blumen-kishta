-- Enable the standard `unaccent` contrib extension so storefront
-- search can fold diacritics: `unaccent('Sträusse')` -> `'Strausse'`.
-- Used by src/lib/search.ts for the /suche page.
--
-- IF NOT EXISTS so a rerun against a prepared Postgres (e.g. a dev
-- container that already has it) is a no-op. Requires a role with
-- CREATEROLE/SUPERUSER to install; both CI's `magenta` role and the
-- production primary have it.
CREATE EXTENSION IF NOT EXISTS unaccent;

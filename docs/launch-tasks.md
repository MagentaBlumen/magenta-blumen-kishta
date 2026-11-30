# Launch tasks — code side only

Everything in this file is work **inside this repository**. It is the subset of
`docs/production-readiness.md` that can be done in code, reviewed in a diff,
and verified by a test or a grep.

Read this file together with `CLAUDE.md`. Nothing here overrides it. Where the
two disagree, `CLAUDE.md` wins.

## Paste this into Claude Code to begin

```
Read CLAUDE.md and docs/launch-tasks.md in full before doing anything.

You are working through the launch task list. Follow this protocol exactly.

ORDER
Work in this order, skipping any task that is already done:
  1, 2, 3, 4, 13, 5, 6, 14, then the batch 16 / 17 / 18 / 11 / 7 / 12,
  then 8, 9, 10.
Task 15 is already implemented. Do not touch it.

PER TASK
1. State the task number and what you are about to change, before changing it.
2. Make the change.
3. Run: npm run lint, npm run typecheck, npm test.
   Also run npm run build at the end of every REVIEW task and at the end of
   the batch. If anything fails, fix it before going further. Never leave the
   gate red and move on.
4. Report: which files changed, what each change does, and anything you were
   unsure about or had to assume.
5. Do not run git commit or git push. Leave the work in the tree for review.

STOPPING
Tasks marked REVIEW touch authorisation, payment, VAT or German
customer-facing copy. After each one, STOP and wait for my approval before
starting the next. End with exactly: "Task N done, waiting for review."

Tasks 16, 17, 18, 11, 7 and 12 are not REVIEW. Chain those without stopping
and report once at the end of the batch.

Task 1 is report-only. Tell me what the uncommitted refactor does, which
parts are complete, and whether it is coherent. Change nothing. If git status
is already clean, skip it and say so.

RULES
- If a task is already implemented, say so and move on. Do not rebuild it, and
  do not improve working code nobody asked you to touch.
- If a task needs the server, DNS, Stripe, .env* or the production database,
  stop and say so. Those are mine to run, from docs/launch-runbook.md.
- Never tick a checkbox in any file. Never report a human step as done.
- If you need a value that is not in this repo, use an obvious placeholder and
  flag it. Never guess a plausible one.
- The stop list below applies to every task, without exception.

Begin.
```

After each REVIEW task: read the diff, then reply `approved, continue` or say
what to change. After the batch: read the diff and commit.

---

## How to work through this file

- **One numbered task per turn.** Do it, say what changed, stop. Wait for a
  review before starting the next.
- Tasks marked **REVIEW** touch payment, authorisation, VAT or German customer
  copy. Those are red zone under `CLAUDE.md`. Produce a diff and explain it;
  do not consider them done until the human says so.
- If a task needs a value that is not in this repo, use an obvious placeholder
  and say so. Never guess a plausible-looking one.
- Do not tick a checkbox in any file. The human tracks status.

## Do not do, under any circumstances

These appear in `docs/production-readiness.md` because a human has to do them.
They are listed here so that reading that file is not mistaken for permission.

- Do not read, write or create `.env`, `.env.production` or any `.env*` file.
- Do not set, print, echo or ask for any key, token, password or secret.
- Do not run anything against the production database. Local dev database only.
- Do not SSH to the server, and do not touch `ufw`, systemd units, timers,
  Caddy config, or the backup and restore scripts.
- Do not run `git commit`, `git push`, `git reset --hard`, or `git clean`.
- Do not register a domain, change DNS, or open an account anywhere.
- Do not modify `src/db/schema/*` without flagging it and waiting for a yes.
- Do not install a dependency without asking first.

---

## 1. Finish or revert the admin status refactor — REVIEW

The working tree has 14 modified files, 3 deletions and one untracked
component (`src/components/admin/status-chip.tsx`). It is a half-finished
refactor of the admin status handling and the Heute screen.

**Do:** read the full diff. Report in plain language what the refactor was
doing, which parts are complete, and which files are inconsistent with each
other. Propose either a short list of edits to finish it, or a revert.

**Do not** commit, and do not revert anything until told which way to go.

**Done when:** the human has a clear answer to "is this safe to commit as is".

## 2. Authorisation guard on every server action — REVIEW

Of the eight server-action files, six call `requireAdmin` or `requireAuth`.
Two do not.

A server action is a network endpoint with a generated ID. It can be invoked
directly, with a crafted POST, bypassing every page-level guard and every
layout check. A page guard is not an authorisation check.

**Do:**

1. List every exported server action in the project, file by file.
2. For each, state which guard it calls, or that it calls none.
3. For each unguarded one, say what an unauthenticated caller could do with
   it, then add the correct guard.
4. Where an action operates on a customer-owned row, the guard must also scope
   to the session's own customer id — not merely "is logged in".

**Done when:** every action has a guard, and the table of action → guard is in
the turn output so it can be checked by eye.

## 3. Order pages must scope to the session, not trust the URL — REVIEW

Order numbers contain four random bytes, which raises the cost of guessing.
That is obfuscation, not authorisation.

**Do:** audit every route that renders an order — the admin order page, the Bon
page, and the customer order pages under `/konto`. For each, confirm the query
filters on the authenticated identity and not only on the order number from
the URL. Fix any that do not.

A guest order has no session. State explicitly how a guest reaches their own
order, and confirm that route cannot be used to enumerate other orders.

**Why it matters:** an order row carries recipient name, address and phone.
Under revFADP, exposing those is a reportable data breach, not a bug.

**Done when:** each route is listed with the predicate it filters on.

## 4. Isolation tests

Add Vitest tests next to the existing six. They must fail if someone later
removes a guard.

- Customer A cannot read customer B's order.
- A logged-out request for a customer order gets 403 or 404, never a render.
- An admin-only query called with a customer session is refused.
- A guest order is not readable by a logged-in customer who did not place it.

**Done when:** the new tests pass, and each one fails when you temporarily
remove the guard it is testing. Show that both ways round.

## 5. Copy audit against `docs/storefront-copy-truth.md` — REVIEW

The design was ported from a mockup that contained claims belonging to a
different florist: "Ecuador-Rosen", "Bestellung bis 14:00 Uhr", "Lieferung am
nächsten Tag". Any of these surviving into production is a false-advertising
problem, not a styling detail.

**Do:** extract every German user-facing string in the project — pages,
components, email templates, metadata, error messages. Compare each against
`docs/storefront-copy-truth.md` and the real policy:

- two delivery runs, 10–12 and 16–18
- 3-hour cutoff before a run, Tuesday 24 hours
- 27 postcodes, delivery by her own van
- no claim about flower origin, freshness guarantee, or next-day delivery
  unless it is in the truth doc

Output a table: string, file, verdict, proposed replacement. Change nothing
until the replacements are approved.

Check Swiss orthography while you are in there: **ß never appears**, it is
always `ss`.

## 6. Invoice correctness on the confirmation email — REVIEW

Per `docs/vat-rates.md`, the order confirmation is the customer's MWST
invoice. It must carry: seller name and address, the MWST number, customer
details, delivery date, itemised supply, price, and **VAT split by rate**.

A bouquet plus a vase is 2.6% and 8.1%. It must render as two lines, not one
blended figure.

**Do:** read the email template and the figures it is handed. Confirm the split
is per rate and comes from stored order values, never recomputed from live
product data. Extend the `email-templates` test with a mixed-rate order and
assert both rate lines appear with the right amounts.

**Done when:** the test proves the two-line split, and the Impressum fields in
the email footer match `docs/vat-rates.md` exactly.

## 7. Legal page field check

The Impressum must carry the exact registered name — `Magenta Blumen - Kishta`,
with the hyphen, not the shop-sign name — the registered address, and the
MWST number as it appears on the Handelsregister extract.

**Do:** check what the page currently renders against those values. Report
mismatches. If a value is absent from the repo, use a placeholder of the form
`[TODO: UID from Handelsregister extract]` and flag it rather than typing a
number from anywhere else.

## 8. Datenschutzerklärung — processor list — REVIEW

Under revFADP the declaration has to name every processor and say where data
is processed. The current page is missing some of this.

**Do:** draft German text naming: Hetzner Online GmbH (server, Nuremberg,
Germany), Cloudflare R2 (images), Stripe (payments), Resend (email), Sentry
(error monitoring, Frankfurt). State plainly that data is processed in
Germany, not Switzerland.

This is a draft for human review. Say so in the output. Do not present it as
legally checked.

## 9. AGB clauses — REVIEW

Four clauses have to exist and currently may not:

- **Substitution** — seasonal availability, the delivered arrangement may
  differ from the photograph.
- **Nobody home** — the three options, and that choosing "leave at the door"
  moves the risk of theft to the buyer.
- **Cancellation and refund** — what can be cancelled and by when, given that
  flowers are perishable and cut to order.
- **Delivery areas and minimum order values.**

Draft each in German, marked as a draft for review.

## 10. Customer anonymisation path

`customer.anonymised_at` exists in the schema. There is no documented way to
use it.

**Do:** implement a server-side function that nulls the personal fields on a
customer — name, email, phone, addresses — sets `anonymised_at`, and leaves
every order row intact, because orders are kept ten years for tax. Add the
procedure to `docs/schema.md` or a short section in the datenschutz docs.

Orders are never hard-deleted (`CLAUDE.md` rule 10). Anonymisation must not
break any order's snapshot values.

**Done when:** a test shows the customer's personal fields are gone and the
order totals, line items and delivery data are unchanged.

## 11. Cookie audit

The cart and session cookies are strictly necessary, so no consent banner is
required. That holds only if nothing analytics-shaped has crept in.

**Do:** list every cookie the app sets and every third-party script the browser
loads. Confirm nothing is tracking. If something is, say so — the answer
changes the legal requirement.

## 12. Secrets must not reach the client bundle

**Do:** run a production build locally, then grep the build output for secret
prefixes and for the names of server-only environment variables. Confirm no
match. Confirm every server-only module that should carry `server-only` does.

Report the commands and their output. Do not print the value of anything you
find — say which file and which variable name, nothing more.

## 13. Webhook raw body

Stripe signature verification needs the unparsed request body.

**Do:** confirm nothing — middleware, proxy, instrumentation, a body parser —
reads or transforms the body of `/api/webhooks/stripe` before the handler.
Confirm the handler reads the raw text, not parsed JSON.

If anything sits in front of that route, say so. Signature verification
failing in production means no order is ever confirmed, and it fails silently
from the customer's point of view.

## 14. Replace `force-dynamic` on the storefront layout

The storefront layout is marked `force-dynamic`. That disables caching for
every page under it: every product page is rendered per request, the server
does far more work than it needs to, and page speed suffers, which hurts the
SEO the catalogue was made searchable for.

**Do:** remove `force-dynamic` from the layout. Use `export const revalidate =
300` on the catalogue and product pages. Keep dynamic rendering only where the
page genuinely depends on the request — cart, checkout, `/konto`, admin.

**Watch for:** availability data must not be cached. The slot calendar and the
run capacity check have to stay live, or a customer can be shown a date that
filled up five minutes ago. If any of that is rendered inside a cached page,
move it behind a dynamic boundary and say which one.

## 15. Health endpoint — ALREADY DONE, do not rebuild

`src/app/api/health/route.ts` exists and is correct: it pings the database,
returns 200 `{ ok: true, db: "ok" }` or 503, leaks nothing, and `/api/` is
already excluded in `robots.ts`.

**Do nothing here.** If asked to work on this task, say it is already
implemented and point at that file. Do not add a second health route, and do
not "improve" it by adding version or environment details to the response —
those are reconnaissance for anyone scanning the host.

## 16. Delivery horizon health check

`generate-runs` extends the bookable window nightly. If it silently stops, the
first symptom is a customer three weeks from now finding no dates — long after
the cause.

**Do:** add a check that reports the furthest bookable delivery date and
whether it is less than 30 days out. Make it callable from the admin
Einstellungen page or as an npm script. Do not wire it into systemd — that is
server-side and out of scope here.

## 17. Dev data cleanup script

`scripts/seed-dev-products.ts` exists, and the products it creates must never
appear in production.

**Do:** add a counterpart script that deletes exactly what the seed created —
`slug LIKE 'dev-%'` — and nothing else. Make it refuse to run unless an
explicit confirmation flag is passed. Print what it would delete before
deleting.

**Do not run it against anything but your local database.** Deleting the
production rows is a human step, done deliberately.

## 18. Rollback section in `docs/deploy.md`

There is a deploy procedure and no documented way back.

**Do:** write a section covering: how to identify the previously running image,
how to bring it back with Docker Compose, what to check afterwards, and what
to do about a database migration that has already applied. Describe commands;
do not run any of them.

---

## UX round — storefront experience

From the 30 November UX audit. These are the gaps that cost orders, ordered by
value against effort. Same protocol as above: one numbered task per turn, gate
after each, stop on anything marked REVIEW.

Three of these touch German customer-facing copy. Do not invent a delivery
promise, a price, a testimonial or a care instruction. Every factual claim must
come from `docs/storefront-copy-truth.md`, `docs/delivery-zones.md`,
`drizzle/seed/01-base.sql` (the `weekly_schedule` and `settings` rows) or the
AGB page. If a claim has no source, use an obvious placeholder and say so.

### 19. Let visitors check delivery before checkout — REVIEW

`PlzForm` is used in exactly one place: `/kasse/lieferung`, which is step two
of checkout. A visitor cannot find out whether we deliver to them until they
have chosen a product, picked a size, added it to the cart and started
checkout. Someone outside the 27 postcodes gets rejected at the end of the
journey instead of the start.

**Do:** add a postcode check that answers "liefern wir zu Ihnen?" in two
places — the home page (in or directly under the hero) and the product detail
page (near the buy box).

**It informs, it does not gate.** Browsing must stay open to visitors who have
not entered a postcode, and to search-engine crawlers. Never block the
catalogue behind the check, and never redirect away from a product page
because the postcode is missing or out of area — pickup customers and visitors
from outside the zone are still customers.

**Three outcomes to handle:**

1. Postcode in an active zone → confirm it, name the Ortschaft, state the
   delivery fee and the zone's minimum order value.
2. Postcode maps to more than one Ortschaft → say we deliver, show the fee
   range, and leave the choice to checkout. **PLZ 5415 is the live case:**
   Nussbaumen at CHF 12 and Rieden at CHF 14. Do not silently pick one, and do
   not state a single fee for an ambiguous postcode.
3. Postcode not in a zone → say so plainly, and offer the two real
   alternatives: collection in the shop, and the phone number from the footer.
   This must not read as a rejection of the visitor.

Reuse the existing zone lookup used by `/kasse/lieferung`; do not write a
second one. Persist the confirmed postcode into the same checkout cookie that
step two already reads, so checkout arrives pre-filled — and make sure that
step is still editable afterwards. Do not persist an Ortschaft choice that the
visitor has not actually made.

**Caching:** the home page and product pages are `revalidate = 300`. The check
must not put zone or availability data inside a cached render. Keep it in a
client component with a server action, the way `/api/cart/count` keeps the cart
badge out of the cached shell.

**Done when:** all three outcomes are reachable by hand, 5415 shows the range
rather than one fee, and the postcode entered on the home page appears
pre-filled at `/kasse/lieferung`.

### 20. Calendar: show the reason on tap, not only on hover

`src/components/storefront/checkout-date-calendar.tsx` takes a per-date German
reason and renders it as `title={reason}`. The comment says "Tooltip only."

`title` does nothing on a touch screen. The date rule has seven conditions —
past the three-hour cutoff, Tuesday's 24-hour lead, a blackout date, a run at
capacity, beyond the bookable horizon, shop closed for collection — and on a
phone all seven look identical: a grey square that ignores taps. The reasons
are already computed and passed in. They are simply rendered where a phone
cannot show them.

**Do:** make a disabled date tappable. On tap, show its reason in a live region
below the calendar grid. Keep the `title` for mouse users.

Make the disabled dates reachable and announced for assistive technology too —
an `aria-disabled` element with a `title` and no focusability tells a keyboard
user nothing.

**Done when:** tapping each kind of unavailable date on a phone viewport
produces its specific reason as visible text, and the reason is announced to a
screen reader.

### 21. Cart thresholds must come from the database — REVIEW

`src/app/(storefront)/warenkorb/page.tsx` hardcodes both of the shop's
commercial numbers:

```ts
const DEFAULT_MIN_ORDER_GROSS = 40;
const FREE_SHIPPING_FROM = 120;
```

Both already live in the database — `free_delivery_over_gross` in `settings`,
and `min_order_gross` per row in `delivery_zone`. The cart is using copies, so
the admin and the storefront can disagree about the same order.

Two live consequences. Changing the free-delivery threshold in Einstellungen
leaves the cart using 120 while checkout uses the new value. And because zone
minimums differ — the cart itself says "In einzelnen Zonen gilt ein höherer
Mindestbestellwert" — a customer in a higher-minimum zone clears the cart gate
at CHF 45 and is rejected at checkout, after typing their address.

**Do:** read both values from the database. The cart page is already
`force-dynamic`, so a direct read is fine; do not add it to
`cached-storefront.ts`. When a postcode is known (task 19 or a returning
checkout cookie), use that zone's `min_order_gross` and name the zone in the
message. When it is not known, use the global default and keep the existing
"in einzelnen Zonen gilt ein höherer Mindestbestellwert" note.

The authority on the figure that blocks the order stays `reserveOrder` —
rule 1 and `docs/checkout-transaction.md`. The cart is showing the customer
what to expect, not deciding it. Do not move the decision into the cart.

**Done when:** changing `free_delivery_over_gross` in Einstellungen changes
what the cart says, with no code edit, and a postcode in a higher-minimum zone
produces that zone's figure in the cart.

### 22. Category pages: sort by price, and paginate

Category pages accept `params` only. There is no `searchParams` handling
anywhere, so there is no sorting, no price filter and no pagination.
`/kategorie/alle-anlaesse` renders the entire catalogue in a single grid.

"Preis aufsteigend" is the most-used control in any shop, and it is absent.

**Do:** add URL-driven sorting — `?sort=preis-auf`, `?sort=preis-ab`,
`?sort=neu` with newest as the default — and pagination at a sensible page
size. Keep it in the URL so a sorted page can be linked and shared, and so it
survives a reload.

Sorting a mix of pricing modes needs a decision: products priced "Auf Anfrage"
have no number to sort by. Put them last in both directions rather than
guessing a value for them, and say in the output that this is what you did.

Set `rel="canonical"` on the unsorted first page and keep sorted or paginated
variants out of the index, so this does not split the SEO work already done.

**Done when:** sort and page persist across a reload, enquiry-priced products
land last, and `revalidate = 300` still applies.

### 23. Substitution note on the product page

The AGB covers substitution properly (Clause on seasonal availability), but
the reassurance is in the terms, where nobody reads it. The doubt happens at
the photograph.

**Do:** one short line near the buy box saying the arrangement is made fresh by
hand and may differ slightly from the photograph by season. Take the substance
from the AGB clause; do not write a stronger or weaker promise than the one
already in the terms.

### 24. A "Lieferung & Abholung" page

Delivery zones, fees, the two daily runs, the cutoffs and the collection option
exist only inside the AGB. Nobody reads terms and conditions to find out
whether we deliver on Sunday.

**Do:** build a page that answers the pre-purchase questions: which postcodes,
what each zone costs, the minimum order, the two windows (10–12 and 16–18),
the three-hour cutoff, Tuesday's 24-hour rule, Sunday delivery, and how
collection works.

Every figure comes from the database or `docs/delivery-zones.md` — generate the
zone table from `delivery_zone` rather than typing 27 rows by hand, so it
cannot drift. Link it from the footer and from the trust strip.

This is also the strongest page we could have for local search. Give it proper
metadata.

**Done when:** the zone table is generated from the database and every time or
fee on the page traces to a row or a documented source.

### 25. Price fallback renders a full stop

`src/components/storefront/product-card.tsx`, around line 86: a `per_unit`
product with no resolvable price returns the string `"."`. A single full stop
appears where the price belongs.

**Do:** render something honest — "Preis auf Anfrage" — and make sure the card
still links through. While you are there, check for the same fallback shape
elsewhere in the card and the buy box.

### 26. Search — propose before building

There is no search field and no search route. The colour and category menus
cover a lot of it, but a visitor who wants an orchid arrives wanting to type
"Orchidee".

**Do not build this yet.** Write a short proposal: what it would search
(product names, categories, colour names), how it would handle German
diacritics and compounds, whether Postgres full-text or a simple `ILIKE` over
names is the right call at this catalogue size, and what it would cost in
caching terms. Then stop.

### 27. Homepage curation — schema change, flag and wait

Two problems, both in `src/app/(storefront)/page.tsx`:

- "Featured" is `orderBy(desc(product.createdAt)).limit(8)` — the eight most
  recently added products. The heading above them says "Die schönsten Blumen
  dieser Woche", which claims a curation the mechanism does not perform.
  Whatever the owner entered last is what the shop calls its most beautiful.
- The occasion tiles are a hardcoded slug list with a hardcoded image map, and
  a `flatMap` that silently drops any slug it cannot find. Renaming or
  deactivating a category in the admin makes a tile vanish with no error and
  no explanation.

The fix needs columns — a curation flag on `product`, an image on `category` —
so this is a schema change.

**Do:** propose the columns and the admin controls that would use them. Do not
touch `src/db/schema/*`. Wait for a yes.

Until then, change nothing on the home page except this: make a missing
occasion slug visible in the server log instead of silently disappearing, so a
renamed category is diagnosable.

---

### Not code — these need the shop owner

Do not attempt these, and do not write placeholder content that could be
mistaken for real:

- **Rechtsform.** The Impressum currently renders "Einzelfirma *(Entwurf)*" —
  the word *draft* is live on a legal page. The value must come off the
  Handelsregister extract. Flag it; do not pick one.
- **Testimonials or references.** The site has no social proof at all. Real
  customer words only. Never invent a quote, a name or a rating.
- **Care tips (Pflegetipps).** Her content, her expertise.
- **Which products are featured, and the occasion tile images** — blocked on
  task 27.

---

## Not in this file, on purpose

These are in `docs/production-readiness.md` and belong to a human:

- Domain handover, DNS, the A record, the Stripe webhook URL
- Stripe live mode, KYC, TWINT activation, live keys
- Resend domain verification, SPF, DKIM, DMARC, the spam test
- Entering the real catalogue and its prices
- Performing and verifying one database restore
- Sentry alert rules, uptime monitor signup, disk alerts
- End-to-end dry runs with real payment methods, on real phones, on a real
  printer
- The open questions for the client and the Treuhänder

If a task in this file appears to require one of those, stop and say so
instead of working around it.

---

## Post-launch backlog

Items deliberately not blocking launch. Written down so they don't
evaporate when the review conversation closes.

### Session invalidation on password change

Flagged in the Session-14 review. The symptom:

- Auth.js is configured with `strategy: "jwt"`. Sessions are signed
  JWTs, not DB-backed rows.
- `resetPasswordAction` and `changePasswordAction` both update
  `customer.password_hash` and send the confirmation mail.
- Neither one invalidates the attacker's existing JWT. If someone
  compromised the account and is currently signed in, the owner's
  "reset my password to lock them out" expectation silently does not
  hold — the attacker stays signed in until their JWT naturally
  expires.

Acceptable at this shop's threat level (one florist, no payment info
in the customer account, low value per account). But the fix is a
one-column schema change + a check in the JWT callback and is cheap
to carry:

1. Add `customer.session_version integer not null default 0`.
2. `resetPasswordAction` + `changePasswordAction` both run
   `update customer set session_version = session_version + 1`
   alongside the hash update.
3. In `src/auth.ts`'s `jwt` callback, store the version onto the
   token at sign-in. On every subsequent request, read the live row's
   `session_version` once (cache or short-circuit as needed) and
   invalidate the token when it doesn't match.

Schema change, so needs the usual flag-and-wait before touching
`src/db/schema/customer.ts`. Not urgent; park it here until it is.

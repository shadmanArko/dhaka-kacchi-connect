# Ordering backend — maintenance guide

## What this is

The API behind the Dhaka Kacchi ordering site: customer accounts (phone/email

- password, OTP-verified at signup), menu, delivery-fee quotes, and order
  creation (with email confirmation + a Telegram alert to the owner). Node.js +
  Postgres, plain `pg` (no ORM), Hono for HTTP routing. Runs as one long-lived
  process — in Docker on the VPS in production, via `npm run dev` locally.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for how the pieces fit together and
why they're structured this way. This file is just "how do I change X."

## Running it locally

```bash
npm install
cp .env.example .env        # fill in DATABASE_URL at minimum
npm run db:migrate          # applies schema.sql — safe to re-run, but see warning below
npm run dev                 # http://localhost:8787, auto-restarts on file changes
```

Without SMTP/Telegram vars set, orders still save correctly — those just log
a warning and skip. **OTP codes and password-reset links are different**:
without `BERLIN_SMS_API_KEY`/`HOSTINGER_SMTP_*` configured, the code/link
is printed to the console instead of actually sent, so registration and
"forgot password" both stay fully testable locally with zero real
credentials — look for a `[dev] ...` line in the server's output.

**`npm run db:migrate` runs `DROP TABLE IF EXISTS` before every
`CREATE TABLE`.** Fine against an empty or throwaway database — it now
refuses to run at all against one with real orders in it, unless you pass
`ALLOW_DESTRUCTIVE_MIGRATE=1` (see `scripts/migrate.ts`). A schema change
against production goes through `migrations-manual/` instead — see that
directory's own README and `schema.sql`'s comment.

## The 5 most common changes

**1. Add or change a menu item**
Edit `MENU` in [src/data.ts](./src/data.ts). That's the only place prices
live — the frontend never sends its own price, so this is the single source
of truth.

**2. Add or change a delivery fee tier**
Edit `DELIVERY_FEE_TIERS` in [src/data.ts](./src/data.ts) — an ordered list
of `{ maxKm, feeCents }`. The first tier whose `maxKm` isn't exceeded wins.
No other file needs to change.

**3. Add a new API endpoint**
In [src/index.ts](./src/index.ts): define a `createRoute({...})` (method,
path, request/response `zod` schemas, `operationId`, `summary`,
`security: []`), then `v1.openapi(route, handler)`. The OpenAPI doc at
`/v1/doc` updates automatically — nothing else to maintain by hand.

**4. Add a new notification channel** (e.g. a future loyalty system)
Add a new file under `src/lib/` that calls `onOrderCreated(...)` from
[src/lib/orderEvents.ts](./src/lib/orderEvents.ts), then import it once from
`src/index.ts` (see how `registerEmailNotifications` and
`registerTelegramNotifications` are wired). No existing file needs to change.

**5. Add a database column**
Add it to the relevant `CREATE TABLE` in [schema.sql](./schema.sql), update
the matching TypeScript type in `src/lib/orders.ts`, and update the
`INSERT`/`UPDATE` in `src/lib/ordersRepository.ts`. Re-run `npm run
db:migrate` against a dev database (see the warning above about real data).

**6. Add a new authenticated route**
Same as #3, but also add `security: [{ bearerAuth: [] }]` to the
`createRoute({...})` call and register the guard once, before any route
definitions: `v1.use("/your-path", requireAuth(sessionsRepository))` — see
[src/lib/authMiddleware.ts](./src/lib/authMiddleware.ts) and how `/orders`,
`/me`, `/auth/logout` already do this in `src/index.ts`.

## Customer accounts

Every order requires a logged-in account — there's no guest checkout.
Registration collects phone/name/DOB/address/email/password, generates a
6-digit code, and texts it via **BerlinSMS's plain SMS API**
([src/lib/berlinSms.ts](./src/lib/berlinSms.ts)) — chosen over BerlinSMS's
separate managed "2FA" product specifically so the message wording is
fully ours to control. The account is only created once that code is
confirmed. Regular login is phone-or-email + password — no OTP on every
login, since that would mean an SMS cost per login instead of a one-time
cost per new customer. "Forgot password" is email-only, on purpose, never
phone/SMS — see [src/lib/auth.ts](./src/lib/auth.ts) for every
OTP/session/lockout/rate-limit constant in one place, and
[ARCHITECTURE.md](./ARCHITECTURE.md) for the full design rationale.

**Customers without a login ("unclaimed").** Every phone number has at most
one `customers` row. People known only from WhatsApp, either recorded by staff on a
phone order or bulk-imported, get an unclaimed row (`claimed_at` NULL,
placeholder email). When they register on the site with that phone, the
verified signup fills in that same row: same customer id, past orders kept,
no duplicate. Why this design: [ARCHITECTURE.md](./ARCHITECTURE.md). Columns came
with `migrations-manual/0005_customer_claiming.sql`.

To import a WhatsApp contacts CSV (header `First Name,Last Name,Phone
Number,Last Activity Date,Notes`, numbers with a `+` country code): it is a
dry run unless you pass `--apply`. Numbers that already belong to a
customer are skipped, so re-running is harmless.

```bash
npm run customers:import-whatsapp -- path/to/contacts.csv           # dry run - writes nothing
npm run customers:import-whatsapp -- path/to/contacts.csv --apply
```

On the VPS the file isn't inside the container, so pipe it in with `-`:
`docker compose exec -T <api-service> npm run customers:import-whatsapp -- - --apply < contacts.csv`.

A logged-in customer's email/phone are permanently locked once verified —
`POST /orders` always takes them from the account, never from the request
body. Name and address stay editable at checkout, and an edit there writes
through to the account for next time.

## Telegram: outbound alerts + inbound "upcoming orders" lookup

Outbound (unchanged): a per-order alert the instant one comes in, plus the
Friday-evening weekly digest script (below). Inbound (new): send the bot
**any** text message from the owner's own chat, and it replies with every
non-cancelled order from today forward, grouped by Saturday — see
`POST /telegram/webhook` in [src/index.ts](./src/index.ts) and
[src/lib/telegram.ts](./src/lib/telegram.ts).

This needs a third env var beyond `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`:
`TELEGRAM_WEBHOOK_SECRET` (any random string, e.g. `openssl rand -hex 32`) —
Telegram echoes it back on every webhook call as the
`X-Telegram-Bot-Api-Secret-Token` header, which is how the route tells a
real Telegram request from anything else. The route 404s until all three
vars are set.

**One-time setup after setting the env vars** (re-run any time the secret
rotates — it's idempotent):

```bash
npm run telegram:set-webhook
```

Verify it took with `GET https://api.telegram.org/bot<token>/getWebhookInfo`
— this is also the main debugging tool if a message to the bot doesn't get
a reply, since the webhook route always responds `200` to Telegram (so
Telegram never retries), meaning failures don't show up any other way.

## Error tracking (Sentry)

`SENTRY_DSN` unset means Sentry never initializes and nothing changes —
same "optional integration degrades gracefully" rule as SMTP/BerlinSMS/
Telegram. Set it and you get, with zero other code:

- Every uncaught exception and unhandled promise rejection process-wide,
  reported before the process exits (Sentry's default integrations include
  `OnUncaughtException`/`OnUnhandledRejection`) — this matters specifically
  because this is a long-lived Node process (see `src/server.ts`), not the
  Cloudflare Workers isolate this app used to run on, where one of these
  used to just be a silently dead process.
- Any error that reaches Hono's `app.onError` in `src/index.ts` — i.e.
  anything thrown in a route handler and not caught locally.
- Everything explicitly passed to `Sentry.captureException(err)` in the
  handful of `.catch()` blocks that were already swallowing errors on
  purpose to protect a more important flow (the Telegram webhook handler,
  `sendPasswordResetEmail`, `sendConfirmationEmail`, `sendTelegramOrderAlert`,
  the Postgres pool's idle-client `error` event) — these already logged to
  `console.error`; Sentry adds an actual alert instead of only showing up in
  `docker compose logs`.

**`src/instrument.ts` must stay the very first import in `src/server.ts`**,
before `@hono/node-server` — Sentry's Node SDK auto-instruments modules
(`http`, `pg`, ...) as they're `require()`'d, which only works if
`Sentry.init()` runs before those modules are first loaded anywhere.

Deliberately **not** using `@sentry/hono` (an alpha package as of writing)
or `@sentry/node`'s own `honoIntegration`/`setupHonoErrorHandler`
(deprecated in favor of that alpha package) — plain `@sentry/node` plus
Hono's native `app.onError()` gets the same error capture without
depending on either. Also deliberately no `tracesSampleRate` — this is
scoped to error tracking, not full APM/tracing.

## Key files, if you need to go deeper

| File                                                                                        | Owns                                                                                                                   |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/config.ts`                                                                             | Reading and validating environment variables                                                                           |
| `src/db.ts`                                                                                 | The Postgres connection pool, plus a `withTransaction`/`isUniqueViolation` helper                                      |
| `src/lib/orders.ts`                                                                         | Order pricing rules — no database, no HTTP                                                                             |
| `src/lib/ordersRepository.ts`                                                               | Reading/writing orders in Postgres                                                                                     |
| `src/lib/customers.ts`                                                                      | Customer domain types — no database, no HTTP                                                                           |
| `src/lib/customersRepository.ts`                                                            | Reading/writing customer accounts in Postgres                                                                          |
| `src/lib/customerInsights.ts`                                                               | Per-customer order stats and segments for the admin Customers page                                                     |
| `src/lib/otpRepository.ts`                                                                  | The 6-digit codes texted at registration                                                                               |
| `src/lib/sessionsRepository.ts`                                                             | Logged-in sessions (a bearer token's hash → customer)                                                                  |
| `src/lib/passwordResetTokensRepository.ts`                                                  | "Forgot password" email links                                                                                          |
| `src/lib/auth.ts`                                                                           | Password hashing, OTP/token generation, and every OTP/session/lockout/rate-limit constant                              |
| `src/lib/authMiddleware.ts`                                                                 | The `requireAuth()` "you must be signed in" check                                                                      |
| `src/lib/delivery.ts`                                                                       | Delivery-fee calculation                                                                                               |
| `src/lib/plzLookup.ts`                                                                      | Postal-code → coordinates lookup                                                                                       |
| `src/lib/orderEvents.ts`                                                                    | The "an order was created" event, and who listens                                                                      |
| `src/lib/email.ts`                                                                          | Order-confirmation and password-reset emails                                                                           |
| `src/lib/berlinSms.ts`                                                                      | The one-time OTP text at registration (BerlinSMS's plain SMS API, custom message)                                      |
| `src/lib/telegram.ts`                                                                       | The owner's per-order alert, plus the inbound `/telegram/webhook` handling (see also `scripts/weeklyDigest.ts`)        |
| `scripts/setTelegramWebhook.ts`                                                             | One-time registration of the inbound webhook URL with Telegram                                                         |
| `src/schemas.ts`                                                                            | Request/response shapes (also generates the OpenAPI doc)                                                               |
| `src/index.ts`                                                                              | Routes — wires schemas, handlers, and the repositories together                                                        |
| `src/server.ts`                                                                             | Process entrypoint (starts the HTTP server, handles shutdown)                                                          |
| `src/instrument.ts`                                                                         | Sentry.init() — must stay the first import in `src/server.ts`                                                          |
| `scripts/weeklyDigest.ts`                                                                   | Friday-evening Telegram summary of the week's orders (cron-triggered, see below)                                       |
| `src/lib/adminUsersRepository.ts` / `adminSessionsRepository.ts` / `adminAuthMiddleware.ts` | Admin panel auth — see below                                                                                           |
| `scripts/createAdminUser.ts`                                                                | One-time (re-runnable) admin account creation/password reset                                                           |
| `scripts/importWhatsAppContacts.ts` / `src/lib/whatsappContactsImport.ts`                   | Bulk-import WhatsApp contacts as unclaimed customers (dry run unless `--apply`); the CSV rules are in the lib file     |
| `migrations-manual/`                                                                        | Additive, hand-run schema changes for a production database that already has real orders — see that directory's README |

## Admin panel

Staff-only (`/v1/admin/*`, gated by `requireAdminAuth`/`admin_sessions` — a
completely separate login/token from customer accounts) endpoints for two
things the self-serve site can't do: recording an order a customer placed
by phone/WhatsApp (`POST /v1/admin/orders`, reusing the exact same
`priceOrder`/`quoteDeliveryForAddress` logic as the public endpoint, but
skipping the Friday-18:00 cutoff via `isValidSaturday` instead of
`isDeliveryDateStillOrderable`), and applying a discount or status change
to an already-placed order (`PATCH /v1/admin/orders/{id}/discount` /
`.../status`).

**Bootstrap the first admin account** (also how you reset a forgotten
password):

```bash
ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD=... npm run admin:create-user
```

A discount is _current state on the order_, not a log — `applyDiscount`
always replaces `discount_cents`/`discount_reason`, never accumulates.
`orders.ts`'s `totalCents(order)` (`subtotal + deliveryFee - discount`) is
the one place a total is computed — every caller (the public API response,
the Telegram alert, the confirmation email, the admin API/UI) goes through
it, so the formula can't drift now that a discount exists. Applying a
discount or changing status fires a new, dedicated notification
(`sendDiscountAppliedEmail`/`sendDiscountAppliedTelegramMessage`) — the
original order-creation email/Telegram alert already went out once and
can't be un-sent, so this is how the customer/owner learn about a change
made afterward.

`orders.status` (`received | confirmed | delivered | cancelled`) was
already a column but nothing ever wrote to it before this — the admin
panel is what makes it real. Once staff mark orders `delivered`, the
warehouse's `make gate` monthly margin report (in the sibling
`dhaka_kacchi_ai_harness` repo) starts actually finding rows instead of
reporting "no delivered orders" every month.

**Frontend**: `src/routes/admin/_layout.tsx` plus its children -
`_layout.index.tsx` (`/admin`), `_layout.login.tsx` (`/admin/login`),
`_layout.orders.new.tsx` (`/admin/orders/new`) - live in the sibling
`dhaka-kacchi-connect` root, not here. Order detail/discount/status
editing is a panel driven by a `?order=` search param on `/admin`, not its
own route - the site ships as a static export with no SPA-fallback
rewrite, so a dynamic route segment can't be reliably deep-linked. See
that repo's own `CLAUDE.md`/`scripts/build-static.mjs` if you're touching
the frontend side.

**Reporting page (`/admin/reporting`)** has five tabs (Overview, Social, Website,
Search, Revenue) and a 7/28/90-day range, both kept in the URL (`?tab=&days=`).
Two routes feed it, both read-only over `WAREHOUSE_DATABASE_URL`:
`GET /v1/admin/reporting` (posts, channel funnel, revenue - `reportingRepository.ts`)
and `GET /v1/admin/reporting/analytics?days=` (followers, website, Search Console,
YouTube - `analyticsRepository.ts`). The analytics route reports each source as its
own section and answers `unavailable` for one that can't be read, so a warehouse
table that isn't there yet (the harness migrations ship separately from this
worker) blanks one block, not the page. Things the numbers will not tell you
unless you know: only `search_site_daily` holds true search totals (the page/query
tables are partial - the page says so with the live percentage); website
`visitors` are per-day and are averaged, never summed across days; the newest
Search Console days (~2) and YouTube days (~3) are absent, not zero, and the
charts stop at the source's last day instead of drawing a false drop; a follower
count has no history before the nightly job started. `/reporting/*` needs its own
`requireAdminAuth` line (`/reporting` alone matches only the exact path).

**Customers page (`/admin/customers`)** lists every customer (one per phone,
with or without a login) and opens a profile panel from `?customer=<id>`, the
same deep-link pattern as `?order=`. Three routes: `GET /v1/admin/customers`
(everyone plus their order stats, capped at 5000; filtering/sorting/search
happen in the page, `src/lib/adminCustomers.ts` in the site), `GET
/v1/admin/customers/{id}` (profile + full order history) and `PATCH
/v1/admin/customers/{id}/notes` (the staff-only note). The numbers come from
`src/lib/customerInsights.ts`: cancelled orders are left out of count and
spend, "total spent" goes through `totalCents()` so it always matches the
order list, and the segment is `no_orders` / `new` / `repeat` / `lapsed`
(no order in over `LAPSED_AFTER_DAYS` = 60 days and nothing upcoming). What
staff never see: password hashes, lockout counters, sessions, and placeholder
values (the `@staff.dhakakacchi.internal` email, 1970-01-01, the "N/A"
address come back as null). `/customers` needs its own `requireAdminAuth`
line next to `/customers/*`.

**Link builder (`/admin/links`)** makes the tagged links that tie a website visit to the
post, story, message or creator that caused it. The rules live in one place,
`src/lib/trackedLinks.ts` (closed lists of sources and mediums, a strict slug format,
and the URL builder): the page offers choices, but a typo like `insta` is rejected with
a plain message rather than silently splitting one post's numbers in two.
`(source, content)` is unique, because that exact pair is how the warehouse resolves a
visit (`channel.platform = utm_source` + `campaign_variant.utm_content`); the same link
again returns the existing one, a clash with different details answers 409. Rows are
append-only except `post_url`, which is filled in after the post is published (the link
has to exist before the post that carries it). `normalizePostUrl` here and
`normalize_post_url` in the warehouse's `ingest/links.py` must stay in step; both are
tested against the same cases. The table is created by hand on production with
`migrations-manual/0004_tracked_links.sql` (it includes the `ordering_app` /
`ordering_reader` grants - without them every request fails with "permission denied").
Links are built from `PUBLIC_SITE_URL`; the page warns loudly if a link would point
anywhere but dhakakacchi.com.

## Deploying

Build and run via Docker (see `Dockerfile`) on the VPS, behind Caddy. See
the shared VPS infrastructure docs in the sibling `dhaka_kacchi_ai_harness`
repo for the full setup (`docker-compose.yml`, Caddy, Postgres roles).

The weekly digest (`npm run digest:weekly`) is a plain script, not a route —
it's meant to be triggered by an OS-level cron job on the VPS at Friday
18:00 Europe/Berlin (the same moment that Saturday's order cutoff closes),
e.g.:

```
0 18 * * 5 cd /opt/dhaka-kacchi/dhaka-kacchi-connect/worker && npm run digest:weekly >> /var/log/dhaka-kacchi-digest.log 2>&1
```

## For a future app

Every route is versioned under `/v1` and typed with `zod`, which generates a
real OpenAPI 3.0 document at `GET /v1/doc`. A future mobile or web app (or an
AI coding agent building one) should generate its API client from that
document rather than hand-reading route code — it's always in sync with the
actual code, since it's generated from the same schemas Hono validates
requests against.

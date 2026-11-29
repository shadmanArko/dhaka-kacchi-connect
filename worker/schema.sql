-- Dhaka Kacchi order backend schema (PostgreSQL)
--
-- Ported 1:1 from the retired Cloudflare D1/SQLite schema. Same lightweight
-- migration philosophy carries over unchanged: one idempotent file, explicit
-- DROP TABLE IF EXISTS before each CREATE, run manually via `npm run
-- db:migrate` (scripts/migrate.ts) - NEVER automatically on container start,
-- since a DROP TABLE in a startup hook is a live-data landmine the day this
-- table stops being empty. There is still no real migrations chain and still
-- no production data worth preserving across a schema change; the day that
-- stops being true is the day to introduce a real migration tool (e.g.
-- node-pg-migrate), not before.
--
-- Type mapping from SQLite, decided deliberately, not defaulted:
--   TEXT                    -> TEXT             (unchanged, INCLUDING
--     created_at/delivery_date - deliberately NOT TIMESTAMPTZ/DATE, so a
--     future SELECT never silently hands back a JS Date where the app
--     expects an ISO string)
--   REAL                    -> DOUBLE PRECISION  (NOT Postgres's own REAL,
--     which is 4-byte single precision and would silently lose coordinate
--     precision - SQLite's REAL is an 8-byte double, matching DOUBLE PRECISION)
--   INTEGER (money, cents)  -> INTEGER            (unchanged - this codebase's
--     house convention is integer minor units, never NUMERIC/float)
--   INTEGER 0/1-as-boolean  -> BOOLEAN            (email_sent, whatsapp_sent -
--     safe because no SELECT anywhere reads these back today)
--   INTEGER PK AUTOINCREMENT -> BIGINT GENERATED ALWAYS AS IDENTITY
--     (order_items.id only - pay the trivial extra-bytes cost now, while the
--     table is empty, rather than ever widen a live primary key later)
--
-- One deliberate ADDITION beyond a faithful port: orders.updated_at. Every
-- design pass this project went through flagged the same gap - no way to do
-- incremental sync, ever, without it. Closing it now costs one column while
-- the table is still empty.
--
-- Customer accounts (added later, same file/philosophy): `created_at` stays
-- TEXT everywhere for the same "never hand back a JS Date where an ISO
-- string is expected" reason above. But `expires_at`/`consumed_at`/
-- `used_at`/`locked_until` on the new tables below are TIMESTAMPTZ, not
-- TEXT - unlike `created_at`, these are always compared against `now()`
-- directly in SQL (`WHERE expires_at > now()`), so they need real
-- timestamp semantics, not string equality. This mirrors why
-- `orders.updated_at` above is already TIMESTAMPTZ, not TEXT: the rule is
-- "TEXT for values only ever passed through," TIMESTAMPTZ for values SQL
-- itself needs to reason about.

DROP TABLE IF EXISTS tracked_links;
DROP TABLE IF EXISTS subscribers;
DROP TABLE IF EXISTS events;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS password_reset_tokens;
DROP TABLE IF EXISTS otp_codes;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS admin_sessions;
DROP TABLE IF EXISTS admin_users;

CREATE TABLE IF NOT EXISTS customers (
  id                    TEXT PRIMARY KEY,               -- e.g. "cust_<uuid>"
  created_at            TEXT NOT NULL,                  -- ISO 8601 UTC
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Both are login identifiers (phone-or-email + password) and are locked
  -- immutable once the account is verified - see auth.ts / CLAUDE.md.
  phone                 TEXT NOT NULL,
  email                 TEXT NOT NULL,
  password_hash         TEXT NOT NULL,                  -- bcrypt hash; the real password is never stored

  name                  TEXT NOT NULL,                  -- editable at checkout
  date_of_birth         TEXT NOT NULL,                  -- ISO date (YYYY-MM-DD)

  -- The customer's saved/default address; editable at checkout, which
  -- writes the edit back here (see ordersRepository.ts's updateProfile).
  address_street        TEXT NOT NULL,
  address_house_number  TEXT NOT NULL,
  address_postal_code   TEXT NOT NULL,
  address_city          TEXT NOT NULL,

  -- Login brute-force guard (see auth.ts). Reset to 0/NULL on a successful login.
  failed_login_count    INTEGER NOT NULL DEFAULT 0,
  locked_until          TIMESTAMPTZ,

  -- One row per phone, login or not (migrations-manual/0005). claimed_at
  -- NULL = an "unclaimed" profile (staff-created on a phone/WhatsApp order,
  -- or imported from WhatsApp contacts): placeholder email, random password
  -- nobody knows, can't be logged into. Registering with that phone fills in
  -- this same row (customersRepository.registerOrClaim) - same id, so orders
  -- already recorded for the person stay theirs.
  source                TEXT NOT NULL DEFAULT 'self_signup'
                          CONSTRAINT customers_source_check
                          CHECK (source IN ('self_signup', 'staff', 'whatsapp_import')),
  claimed_at            TIMESTAMPTZ,
  staff_notes           TEXT                            -- staff-only; never returned to the customer
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_email ON customers(email);

-- Registration-only: a 6-digit code texted to a phone to prove it's real
-- before an account is created. The pending_* columns hold the whole
-- would-be account until the code is confirmed, so an abandoned signup
-- never leaves a half-created `customers` row behind - see auth.ts /
-- customersRepository.ts.
--
-- This app generates the code itself and texts it via BerlinSMS's plain
-- SMS API (see berlinSms.ts) - chosen over BerlinSMS's managed 2FA product
-- specifically so the message text is fully customizable (the managed 2FA
-- product's wording isn't).
CREATE TABLE IF NOT EXISTS otp_codes (
  id                             TEXT PRIMARY KEY,       -- e.g. "otp_<uuid>"
  created_at                     TEXT NOT NULL,
  expires_at                     TIMESTAMPTZ NOT NULL,
  consumed_at                    TIMESTAMPTZ,             -- set once verified; NULL while pending
  attempts                       INTEGER NOT NULL DEFAULT 0,

  phone                          TEXT NOT NULL,           -- the phone the code was texted to
  ip_address                     TEXT,                    -- for the per-IP send-rate limit; NULL if unknown
  code_hash                      TEXT NOT NULL,           -- sha256 of the 6-digit code; the raw code is never stored

  pending_name                   TEXT NOT NULL,
  pending_email                  TEXT NOT NULL,
  pending_password_hash          TEXT NOT NULL,
  pending_date_of_birth          TEXT NOT NULL,
  pending_address_street         TEXT NOT NULL,
  pending_address_house_number   TEXT NOT NULL,
  pending_address_postal_code    TEXT NOT NULL,
  pending_address_city           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otp_codes_phone ON otp_codes(phone);
CREATE INDEX IF NOT EXISTS idx_otp_codes_ip_address ON otp_codes(ip_address);

-- "Forgot password," email-only (never phone/SMS - a deliberate choice, see
-- CLAUDE.md). One row per emailed reset link.
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id            TEXT PRIMARY KEY,                        -- e.g. "prt_<uuid>"
  created_at    TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,                              -- set once the link is used; NULL while pending
  customer_id   TEXT NOT NULL REFERENCES customers(id),
  token_hash    TEXT NOT NULL                             -- sha256 of the token in the emailed link; raw token never stored
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_password_reset_tokens_token_hash ON password_reset_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_customer_id ON password_reset_tokens(customer_id);

-- One row per logged-in device. Logging out deletes the row outright
-- (simplest correct revocation - no soft-delete/`revoked_at` bookkeeping to
-- filter around on every lookup).
CREATE TABLE IF NOT EXISTS sessions (
  id            TEXT PRIMARY KEY,                        -- e.g. "sess_<uuid>"
  created_at    TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  customer_id   TEXT NOT NULL REFERENCES customers(id),
  token_hash    TEXT NOT NULL                             -- sha256 of the bearer token; raw token never stored
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_customer_id ON sessions(customer_id);

-- Staff/owner accounts for the admin panel (manual order entry, discounts,
-- status updates) - a completely separate identity space from `customers`/
-- `sessions` above, never sharing a token namespace with a customer login.
-- In production these are additionally locked down so the warehouse's
-- read-only `ordering_reader` role (see the sibling harness repo's
-- postgres-init script) can never read password/token hashes here - see
-- migrations-manual/0001_admin_and_order_extensions.sql, which is how this
-- table actually reaches the live database (never via `npm run db:migrate`,
-- which would DROP TABLE every real order first - see the top of this file).
CREATE TABLE IF NOT EXISTS admin_users (
  id             TEXT PRIMARY KEY,           -- e.g. "adm_<uuid>"
  created_at     TEXT NOT NULL,
  email          TEXT NOT NULL,
  password_hash  TEXT NOT NULL,              -- bcrypt hash; the real password is never stored
  name           TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id             TEXT PRIMARY KEY,           -- e.g. "asess_<uuid>"
  created_at     TEXT NOT NULL,
  expires_at     TIMESTAMPTZ NOT NULL,
  admin_user_id  TEXT NOT NULL REFERENCES admin_users(id),
  token_hash     TEXT NOT NULL               -- sha256 of the bearer token; raw token never stored
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_sessions_token_hash ON admin_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin_user_id ON admin_sessions(admin_user_id);

CREATE TABLE IF NOT EXISTS orders (
  id                    TEXT PRIMARY KEY,               -- e.g. "ord_<uuid>"
  created_at            TEXT NOT NULL,                  -- ISO 8601 UTC
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivery_date         TEXT NOT NULL,                  -- ISO date (YYYY-MM-DD), always a Saturday

  fulfillment_type      TEXT NOT NULL,                  -- 'pickup' | 'delivery'

  -- Delivery-only fields; NULL when fulfillment_type = 'pickup'.
  address_street        TEXT,
  address_house_number  TEXT,
  address_postal_code   TEXT,
  address_city          TEXT,                           -- free text; UI defaults to 'Berlin' but user can edit
  address_lat           DOUBLE PRECISION,                -- snapshot at order time (audit/debug)
  address_lng           DOUBLE PRECISION,
  distance_km           DOUBLE PRECISION,                -- straight-line km from the kitchen, snapshot at order time
  delivery_fee_cents    INTEGER NOT NULL DEFAULT 0,      -- server-computed; always 0 for pickup

  -- Every order belongs to a real account now (no more guest checkout).
  -- customer_name/email/phone stay exactly as they were - a snapshot of
  -- the order at the time it was placed, same convention order_items.name
  -- already uses for menu items - NOT a join to `customers`, so an account
  -- edit made later never silently rewrites a past order's record.
  customer_id           TEXT NOT NULL REFERENCES customers(id),
  customer_name         TEXT NOT NULL,
  customer_email        TEXT NOT NULL,
  customer_phone        TEXT NOT NULL,
  notes                 TEXT,
  subtotal_cents        INTEGER NOT NULL,                -- items only, excludes delivery_fee_cents/discount_cents
  payment_method        TEXT NOT NULL DEFAULT 'cash_on_delivery',
  status                TEXT NOT NULL DEFAULT 'received' -- received | confirmed | delivered | cancelled
                          CHECK (status IN ('received', 'confirmed', 'delivered', 'cancelled')),
  email_sent            BOOLEAN NOT NULL DEFAULT FALSE,
  telegram_sent         BOOLEAN NOT NULL DEFAULT FALSE,  -- replaces whatsapp_sent - see telegram.ts

  -- Staff-applied discount (admin panel only - see worker/CLAUDE.md).
  -- Current state, not a log: applying a new discount REPLACES these
  -- three fields rather than accumulating. subtotal_cents above is never
  -- touched by a discount - it stays a pure function of priceOrder()/menu
  -- prices, so orders.ts::totalCents() is the one place that combines
  -- subtotal + delivery fee - discount into what the customer actually
  -- owes. See ordersRepository.ts's applyDiscount().
  discount_cents        INTEGER NOT NULL DEFAULT 0
                          CHECK (discount_cents >= 0 AND discount_cents <= subtotal_cents + delivery_fee_cents),
  discount_reason       TEXT,
  discounted_at         TIMESTAMPTZ,

  -- 'staff' for an order entered via the admin panel on a customer's
  -- behalf (phone/WhatsApp order); 'customer' for the normal self-serve
  -- flow. Reporting-only today - see worker/CLAUDE.md.
  created_by            TEXT NOT NULL DEFAULT 'customer'
                          CHECK (created_by IN ('customer', 'staff'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id           TEXT NOT NULL REFERENCES orders(id),
  sku                TEXT NOT NULL,                 -- e.g. "kacchi_taster", "kacchi_regular", "borhani"
  name               TEXT NOT NULL,                 -- snapshot of the item name at order time
  unit_price_cents   INTEGER NOT NULL,               -- snapshot of the price at order time
  quantity           INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_delivery_date ON orders(delivery_date);
CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders(customer_id);

-- Marketing/behavioral event capture (added with migrations-manual/0002) -
-- see that file's header for the full design rationale, including why this
-- is NOT revoked from ordering_reader the way admin_users/admin_sessions
-- are: it exists specifically to be read cross-repo by the sibling
-- dhaka_kacchi_ai_harness warehouse.
CREATE TABLE IF NOT EXISTS events (
  id             TEXT PRIMARY KEY,           -- e.g. "evt_<uuid>"
  event_name     TEXT NOT NULL,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  source         TEXT NOT NULL DEFAULT 'website',
  anonymous_id   TEXT,
  session_id     TEXT,
  customer_id    TEXT REFERENCES customers(id),
  order_id       TEXT REFERENCES orders(id),
  ip_address     TEXT,
  properties     JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_events_event_name ON events(event_name);
CREATE INDEX IF NOT EXISTS idx_events_occurred_at ON events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_customer_id ON events(customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_ip_address_occurred_at ON events(ip_address, occurred_at);

-- Newsletter list (migrations-manual/0003). The API also creates/upgrades this
-- table itself at startup (subscribersRepository.ensureSchema), so on a normal
-- deploy nothing has to be run by hand. Double opt-in: pending -> confirmed;
-- unsubscribed rows are kept (never re-mailed) so a re-signup is recognised.
CREATE TABLE IF NOT EXISTS subscribers (
  id                        TEXT PRIMARY KEY,           -- e.g. "sub_<uuid>"
  created_at                TEXT NOT NULL,
  email                     TEXT NOT NULL,              -- lowercased
  locale                    TEXT NOT NULL DEFAULT 'en',
  status                    TEXT NOT NULL DEFAULT 'pending',  -- pending | confirmed | unsubscribed
  confirm_token_hash        TEXT,
  confirm_expires_at        TIMESTAMPTZ,
  confirmed_at              TIMESTAMPTZ,
  source                    TEXT,
  unsubscribe_token         TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  unsubscribed_at           TIMESTAMPTZ,
  last_confirmation_sent_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscribers_email ON subscribers(email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscribers_unsubscribe_token ON subscribers(unsubscribe_token);
CREATE INDEX IF NOT EXISTS idx_subscribers_confirm_token_hash ON subscribers(confirm_token_hash);

-- Tagged links created in the admin Link builder (added with
-- migrations-manual/0004) - see that file's header for the design.
CREATE TABLE IF NOT EXISTS tracked_links (
  id                TEXT PRIMARY KEY,           -- e.g. "lnk_<uuid>"
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        TEXT,
  label             TEXT NOT NULL,
  source            TEXT NOT NULL,
  medium            TEXT NOT NULL,
  campaign          TEXT NOT NULL,
  content           TEXT NOT NULL,
  destination_path  TEXT NOT NULL DEFAULT '/',
  url               TEXT NOT NULL,
  post_url          TEXT,
  CONSTRAINT uq_tracked_links_source_content UNIQUE (source, content)
);
CREATE INDEX IF NOT EXISTS idx_tracked_links_created_at ON tracked_links(created_at DESC);

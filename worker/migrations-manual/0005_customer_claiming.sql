-- PRODUCTION-ONLY, hand-run migration. Apply with, e.g.:
--   docker compose exec -T postgres psql -U postgres ordering \
--     < worker/migrations-manual/0005_customer_claiming.sql
--
-- NEVER apply this via `npm run db:migrate` - see 0001's header and this
-- directory's README. Additive, and safe to re-run (every backfill below
-- only touches rows that a previous run could not have already settled).
--
-- RUN THIS BEFORE DEPLOYING THE CODE THAT NEEDS IT. The backend reads
-- `claimed_at` on every login/registration, and deploy-backend.yml ships on
-- every push to main. The new columns have defaults, so the OLD code keeps
-- working unchanged once this file has run - apply it first, then push.
--
-- What this adds: one customer row per phone number, whether or not that
-- person has ever set a password.
--
--   claimed_at   NULL  = an "unclaimed" profile: created by staff (a phone/
--                        WhatsApp order) or imported from WhatsApp contacts.
--                        It has a placeholder email and a random password
--                        nobody knows, so it can't be logged into.
--                NOT NULL = the customer has a login of their own.
--   source       how the row first came to exist - never changes afterwards.
--   staff_notes  free text for staff only; never returned to the customer
--                (toPublicCustomer is an explicit allowlist).
--
-- When an unclaimed person registers normally (phone + SMS code), the
-- registration fills in THEIR existing row instead of inserting a second one
-- (customersRepository.registerOrClaim): same customer id, so any orders
-- staff already recorded for them stay theirs. See worker/ARCHITECTURE.md.

ALTER TABLE customers ADD COLUMN IF NOT EXISTS source      TEXT NOT NULL DEFAULT 'self_signup';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS claimed_at  TIMESTAMPTZ;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS staff_notes TEXT;

DO $$ BEGIN
  ALTER TABLE customers ADD CONSTRAINT customers_source_check
    CHECK (source IN ('self_signup', 'staff', 'whatsapp_import'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Backfill 1: which existing rows did staff create (admin "new customer" on a
-- phone order) rather than the customer themself? Conservative on purpose -
-- wrongly marking a real customer unclaimed would lock them out, wrongly
-- leaving a staff row claimed only means that one person keeps today's
-- behaviour. So a row is 'staff' only when BOTH hold:
--   * no consumed registration code was ever sent to its phone (every
--     self-signup consumes one, and otp_codes rows are never deleted), and
--   * positive staff evidence: the staff placeholder email, or a staff-entered
--     order created within seconds of the customer row itself.
-- `claimed_at IS NULL` keeps a re-run from touching anything created later.
UPDATE customers c
SET source = 'staff'
WHERE c.source = 'self_signup'
  AND c.claimed_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM otp_codes o WHERE o.phone = c.phone AND o.consumed_at IS NOT NULL
  )
  AND (
    c.email LIKE '%@staff.dhakakacchi.internal'
    OR EXISTS (
      SELECT 1 FROM orders o
      WHERE o.customer_id = c.id
        AND o.created_by = 'staff'
        AND abs(extract(epoch FROM (o.created_at::timestamptz - c.created_at::timestamptz))) < 10
    )
  );

-- Backfill 2: every self-signup row already has a login.
UPDATE customers
SET claimed_at = created_at::timestamptz
WHERE source = 'self_signup' AND claimed_at IS NULL;

-- Backfill 3: a staff-created customer who has since set their own password
-- through "forgot password" (possible when staff entered their real email)
-- already has a login too.
UPDATE customers c
SET claimed_at = t.first_used
FROM (
  SELECT customer_id, min(used_at) AS first_used
  FROM password_reset_tokens
  WHERE used_at IS NOT NULL
  GROUP BY customer_id
) t
WHERE t.customer_id = c.id AND c.source = 'staff' AND c.claimed_at IS NULL;

-- For the record, what this run produced:
SELECT source, (claimed_at IS NOT NULL) AS has_login, count(*)
FROM customers GROUP BY 1, 2 ORDER BY 1, 2;

-- No GRANTs needed: new columns on an existing table inherit its table-level
-- grants (ordering_app's SELECT/INSERT/UPDATE, ordering_reader's SELECT).

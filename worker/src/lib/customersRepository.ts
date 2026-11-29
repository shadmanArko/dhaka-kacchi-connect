import type { Pool } from "pg";
import type {
  AddressFields,
  CustomerAdminRecord,
  CustomerRecord,
  CustomerSource,
} from "./customers";

/**
 * Everything a route handler needs to persist/read a customer account - and
 * nothing about HOW (Postgres, a fake, a future different database). Mirrors
 * ordersRepository.ts's OrdersRepository exactly: route handlers depend on
 * this interface, never on `pg`/`Pool` directly.
 */

/** A customer row plus the login-lockout bookkeeping columns - only ever
 * needed by the login flow, so kept out of the pure CustomerRecord type. */
export type CustomerAuthRecord = CustomerRecord & {
  failedLoginCount: number;
  lockedUntil: string | null; // ISO 8601, or null if not locked
  /** False for an unclaimed profile (staff-created or WhatsApp-imported):
   * nobody knows its password, so it must never be logged into. */
  claimed: boolean;
};

/** What registerOrClaim did: filled in an existing unclaimed row for this
 * phone (keeping its id and order history), or inserted a brand-new one. */
export type RegisterOrClaimResult = { customer: CustomerRecord; claimedExisting: boolean };

export interface CustomersRepository {
  findByPhoneOrEmail(identifier: string): Promise<CustomerAuthRecord | null>;
  findById(id: string): Promise<CustomerRecord | null>;
  /**
   * Whether registering with this phone/email must be refused: the phone
   * already has a login of its own, or the email belongs to a DIFFERENT
   * phone's row. An unclaimed row for this same phone is not a conflict -
   * registering is exactly how that person claims it.
   */
  registrationBlocked(phone: string, email: string): Promise<boolean>;
  /**
   * The end of a verified registration. If an unclaimed row exists for this
   * phone, fills it in with the registrant's details and marks it claimed
   * (same id, created_at and source); otherwise inserts a new self-signup
   * row. `customer.id`/`createdAt` are used only for the insert case.
   * Throws a unique violation if the phone is already claimed or the email
   * is taken - callers turn that into "already registered".
   */
  registerOrClaim(customer: CustomerRecord): Promise<RegisterOrClaimResult>;
  /**
   * Adds a customer we know only by phone (and usually name) - a staff phone
   * order or a WhatsApp import. Never claimed: the caller passes a random,
   * never-communicated password hash. Returns false, changing nothing, if
   * the phone (or email) already belongs to a customer, so re-running an
   * import is harmless.
   */
  insertUnclaimedCustomer(
    customer: CustomerRecord,
    details: { source: Exclude<CustomerSource, "self_signup">; staffNotes?: string | null },
  ): Promise<boolean>;
  /** Address is optional: a pickup order never collects one, and updating a
   * customer's name shouldn't require overwriting their saved address with
   * nothing. */
  updateProfile(id: string, updates: { name: string; address?: AddressFields }): Promise<void>;
  updatePassword(id: string, passwordHash: string): Promise<void>;
  /** Admin panel: every customer, newest first, capped at `limit`. */
  listForAdmin(limit: number): Promise<CustomerAdminRecord[]>;
  findAdminById(id: string): Promise<CustomerAdminRecord | null>;
  /** Replaces the staff-only note (null clears it). False if no such customer. */
  updateStaffNotes(id: string, staffNotes: string | null): Promise<boolean>;
  recordFailedLogin(id: string, lockUntil: Date | null): Promise<void>;
  recordSuccessfulLogin(id: string): Promise<void>;
}

type CustomerRow = {
  id: string;
  created_at: string;
  phone: string;
  email: string;
  password_hash: string;
  name: string;
  date_of_birth: string;
  address_street: string;
  address_house_number: string;
  address_postal_code: string;
  address_city: string;
  failed_login_count: number;
  locked_until: string | null;
  // TIMESTAMPTZ: node-postgres hands these back as Date objects.
  claimed_at: Date | null;
  source: CustomerSource;
  staff_notes: string | null;
};

function rowToAdminCustomer(row: CustomerRow): CustomerAdminRecord {
  return {
    ...rowToCustomer(row),
    source: row.source,
    claimedAt: row.claimed_at ? row.claimed_at.toISOString() : null,
    staffNotes: row.staff_notes,
  };
}

function rowToCustomer(row: CustomerRow): CustomerRecord {
  return {
    id: row.id,
    createdAt: row.created_at,
    phone: row.phone,
    email: row.email,
    name: row.name,
    dateOfBirth: row.date_of_birth,
    address: {
      street: row.address_street,
      houseNumber: row.address_house_number,
      postalCode: row.address_postal_code,
      city: row.address_city,
    },
    passwordHash: row.password_hash,
  };
}

export function createPostgresCustomersRepository(pool: Pool): CustomersRepository {
  return {
    async findByPhoneOrEmail(identifier) {
      const result = await pool.query<CustomerRow>(
        "SELECT * FROM customers WHERE phone = $1 OR email = $1",
        [identifier],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        ...rowToCustomer(row),
        failedLoginCount: row.failed_login_count,
        lockedUntil: row.locked_until,
        claimed: row.claimed_at !== null,
      };
    },

    async findById(id) {
      const result = await pool.query<CustomerRow>("SELECT * FROM customers WHERE id = $1", [id]);
      const row = result.rows[0];
      return row ? rowToCustomer(row) : null;
    },

    async registrationBlocked(phone, email) {
      const result = await pool.query(
        `SELECT 1 FROM customers
         WHERE (phone = $1 AND claimed_at IS NOT NULL)
            OR (email = $2 AND phone <> $1)
         LIMIT 1`,
        [phone, email],
      );
      return result.rowCount! > 0;
    },

    async registerOrClaim(customer) {
      // One atomic UPDATE, not SELECT-then-UPDATE: `claimed_at IS NULL` in
      // the WHERE makes two racing claims for one phone impossible - the
      // second matches nothing, falls through to the INSERT, and hits the
      // unique phone index. Lockout counters are reset because nobody could
      // have legitimately failed a login on an account that had no login.
      const claimed = await pool.query<CustomerRow>(
        `UPDATE customers
         SET email = $2, password_hash = $3, name = $4, date_of_birth = $5,
             address_street = $6, address_house_number = $7,
             address_postal_code = $8, address_city = $9,
             claimed_at = now(), failed_login_count = 0, locked_until = NULL,
             updated_at = now()
         WHERE phone = $1 AND claimed_at IS NULL
         RETURNING *`,
        [
          customer.phone,
          customer.email,
          customer.passwordHash,
          customer.name,
          customer.dateOfBirth,
          customer.address.street,
          customer.address.houseNumber,
          customer.address.postalCode,
          customer.address.city,
        ],
      );
      if (claimed.rows[0]) {
        return { customer: rowToCustomer(claimed.rows[0]), claimedExisting: true };
      }

      await pool.query(
        `INSERT INTO customers
          (id, created_at, phone, email, password_hash, name, date_of_birth,
           address_street, address_house_number, address_postal_code, address_city,
           source, claimed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'self_signup',now())`,
        [
          customer.id,
          customer.createdAt,
          customer.phone,
          customer.email,
          customer.passwordHash,
          customer.name,
          customer.dateOfBirth,
          customer.address.street,
          customer.address.houseNumber,
          customer.address.postalCode,
          customer.address.city,
        ],
      );
      return { customer, claimedExisting: false };
    },

    async insertUnclaimedCustomer(customer, { source, staffNotes }) {
      // ON CONFLICT DO NOTHING (no target) covers both unique indexes, phone
      // and email, and is race-safe where a "does it exist?" check is not.
      const result = await pool.query(
        `INSERT INTO customers
          (id, created_at, phone, email, password_hash, name, date_of_birth,
           address_street, address_house_number, address_postal_code, address_city,
           source, claimed_at, staff_notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULL,$13)
         ON CONFLICT DO NOTHING`,
        [
          customer.id,
          customer.createdAt,
          customer.phone,
          customer.email,
          customer.passwordHash,
          customer.name,
          customer.dateOfBirth,
          customer.address.street,
          customer.address.houseNumber,
          customer.address.postalCode,
          customer.address.city,
          source,
          staffNotes ?? null,
        ],
      );
      return result.rowCount === 1;
    },

    async updateProfile(id, { name, address }) {
      if (address) {
        await pool.query(
          `UPDATE customers
           SET name = $1, address_street = $2, address_house_number = $3,
               address_postal_code = $4, address_city = $5, updated_at = now()
           WHERE id = $6`,
          [name, address.street, address.houseNumber, address.postalCode, address.city, id],
        );
      } else {
        await pool.query("UPDATE customers SET name = $1, updated_at = now() WHERE id = $2", [
          name,
          id,
        ]);
      }
    },

    async listForAdmin(limit) {
      const result = await pool.query<CustomerRow>(
        "SELECT * FROM customers ORDER BY created_at DESC LIMIT $1",
        [limit],
      );
      return result.rows.map(rowToAdminCustomer);
    },

    async findAdminById(id) {
      const result = await pool.query<CustomerRow>("SELECT * FROM customers WHERE id = $1", [id]);
      const row = result.rows[0];
      return row ? rowToAdminCustomer(row) : null;
    },

    async updateStaffNotes(id, staffNotes) {
      const result = await pool.query(
        "UPDATE customers SET staff_notes = $1, updated_at = now() WHERE id = $2",
        [staffNotes, id],
      );
      return result.rowCount === 1;
    },

    async updatePassword(id, passwordHash) {
      // A password the customer chose themself means the account now has a
      // login - this is how a staff-created customer with a real email can
      // claim it via "forgot password" (placeholder emails never get a link).
      await pool.query(
        `UPDATE customers
         SET password_hash = $1, claimed_at = COALESCE(claimed_at, now()), updated_at = now()
         WHERE id = $2`,
        [passwordHash, id],
      );
    },

    async recordFailedLogin(id, lockUntil) {
      await pool.query(
        `UPDATE customers
         SET failed_login_count = failed_login_count + 1,
             locked_until = COALESCE($2, locked_until),
             updated_at = now()
         WHERE id = $1`,
        [id, lockUntil],
      );
    },

    async recordSuccessfulLogin(id) {
      await pool.query(
        "UPDATE customers SET failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE id = $1",
        [id],
      );
    },
  };
}

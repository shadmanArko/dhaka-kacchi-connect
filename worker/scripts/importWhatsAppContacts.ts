// Imports WhatsApp contacts as UNCLAIMED customers - one row per phone, no
// login yet. When one of them later registers on the site with the same
// phone, registration fills in that row instead of creating a duplicate
// (customersRepository.registerOrClaim), so their customer id never changes.
//
// DRY RUN BY DEFAULT - prints exactly what would happen and writes nothing.
// Add --apply to actually insert. Safe to re-run: a phone that already
// belongs to any customer (signed up, staff-created, or imported last time)
// is skipped, never updated.
//
//   npm run customers:import-whatsapp -- ~/Downloads/dhaka_kacchi_customers.csv
//   npm run customers:import-whatsapp -- ~/Downloads/dhaka_kacchi_customers.csv --apply
//
// On the VPS the CSV isn't inside the container, so pass "-" and pipe it in:
//   docker compose exec -T <api-service> npm run customers:import-whatsapp -- - --apply < contacts.csv
//
// Needs migrations-manual/0005_customer_claiming.sql applied first.
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { config } from "../src/config";
import { generateSessionToken, hashPassword } from "../src/lib/auth";
import {
  PLACEHOLDER_ADDRESS,
  PLACEHOLDER_DATE_OF_BIRTH,
  placeholderEmailForPhone,
  type CustomerRecord,
} from "../src/lib/customers";
import { createPostgresCustomersRepository } from "../src/lib/customersRepository";
import { parseContactsCsv, staffNotesFor } from "../src/lib/whatsappContactsImport";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const path = args.find((a) => !a.startsWith("--"));
  if (!path) {
    console.error("Usage: npm run customers:import-whatsapp -- <file.csv | -> [--apply]");
    process.exitCode = 1;
    return;
  }

  const text = path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
  const { contacts, rejected, duplicates } = parseContactsCsv(text);

  const pool = new Pool({ connectionString: config.databaseUrl });
  try {
    const migrated = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = 'customers' AND column_name = 'claimed_at'`,
    );
    if (migrated.rowCount === 0) {
      console.error(
        "customers.claimed_at is missing - apply migrations-manual/0005_customer_claiming.sql first.",
      );
      process.exitCode = 1;
      return;
    }

    const repo = createPostgresCustomersRepository(pool);
    const importedOn = new Date().toISOString().slice(0, 10);
    const toAdd: typeof contacts = [];
    const existing: { line: number; phone: string; name: string; hasLogin: boolean }[] = [];

    for (const contact of contacts) {
      const found = await repo.findByPhoneOrEmail(contact.phone);
      if (found) {
        existing.push({
          line: contact.line,
          phone: contact.phone,
          name: found.name,
          hasLogin: found.claimed,
        });
      } else {
        toAdd.push(contact);
      }
    }

    let added = 0;
    let raced = 0;
    if (apply) {
      for (const contact of toAdd) {
        const record: CustomerRecord = {
          id: `cust_${crypto.randomUUID()}`,
          createdAt: new Date().toISOString(),
          phone: contact.phone,
          email: placeholderEmailForPhone(contact.phone),
          name: contact.name,
          dateOfBirth: PLACEHOLDER_DATE_OF_BIRTH,
          address: PLACEHOLDER_ADDRESS,
          // Random and never shown to anyone: an unclaimed row can't be
          // logged into (login also checks claimed), only claimed by
          // registering with this phone.
          passwordHash: await hashPassword(generateSessionToken()),
        };
        const inserted = await repo.insertUnclaimedCustomer(record, {
          source: "whatsapp_import",
          staffNotes: staffNotesFor(contact, importedOn),
        });
        if (inserted) added++;
        else raced++; // someone registered between the check above and now
      }
    }

    console.log(
      apply
        ? "\n=== WhatsApp import (APPLIED) ==="
        : "\n=== WhatsApp import (DRY RUN - nothing written) ===",
    );
    console.log(`Rows in file with a valid phone: ${contacts.length}`);

    console.log(`\nAlready customers - skipped (${existing.length}):`);
    for (const e of existing) {
      console.log(
        `  line ${e.line}  ${e.phone}  ${e.name}  [${e.hasLogin ? "has login" : "no login yet"}]`,
      );
    }

    console.log(
      `\n${apply ? "Added" : "Would add"} as unclaimed customers (${apply ? added : toAdd.length}):`,
    );
    for (const c of toAdd) {
      console.log(
        `  line ${c.line}  ${c.phone}  ${c.name}${c.notes ? `  - note: ${c.notes}` : ""}`,
      );
    }
    if (raced > 0) console.log(`\n${raced} became customers mid-run and were skipped.`);

    if (duplicates.length > 0) {
      console.log(`\nSame phone twice in the file - later row ignored (${duplicates.length}):`);
      for (const d of duplicates)
        console.log(`  line ${d.line}  ${d.phone}  (first on line ${d.firstSeenLine})`);
    }
    if (rejected.length > 0) {
      console.log(`\nRejected - fix in the CSV and re-run (${rejected.length}):`);
      for (const r of rejected) console.log(`  line ${r.line}  ${r.reason}  | ${r.raw}`);
    }
    if (!apply) console.log("\nRe-run with --apply to write these.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("importWhatsAppContacts failed:", err);
  process.exitCode = 1;
});

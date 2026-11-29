/**
 * Pure parsing for the WhatsApp-contacts import (scripts/importWhatsAppContacts.ts)
 * - no database, no file system, so every rule here is unit-tested.
 *
 * Input is a CSV with the header
 *   First Name,Last Name,Phone Number,Last Activity Date,Notes
 * exported from WhatsApp by hand. Each valid row becomes an UNCLAIMED customer
 * (see migrations-manual/0005): known by phone and name only, until the person
 * registers on the site with that phone and claims the row.
 */
import { isValidPhone, normalizePhone } from "./phone";

/** Shown in the admin panel for a contact with no name on WhatsApp. Replaced
 * by the person's real name the moment they register. */
export const NAMELESS_CONTACT_NAME = "WhatsApp contact";

export type ContactRow = {
  line: number; // 1-based line in the file, for error messages
  phone: string; // E.164
  name: string;
  lastActivityOn: string | null; // YYYY-MM-DD
  notes: string | null;
};

export type RejectedRow = { line: number; raw: string; reason: string };

export type ParsedContacts = {
  contacts: ContactRow[];
  rejected: RejectedRow[];
  /** Later rows whose phone already appeared earlier in the same file. */
  duplicates: { line: number; phone: string; firstSeenLine: number }[];
};

const EXPECTED_HEADER = ["first name", "last name", "phone number", "last activity date", "notes"];

/** RFC 4180 CSV: quoted fields, "" as an escaped quote, commas and newlines
 * inside quotes. Returns each record with the 1-based line it started on. */
export function parseCsv(text: string): { line: number; fields: string[] }[] {
  const records: { line: number; fields: string[] }[] = [];
  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const src = text.replace(/^\uFEFF/, ""); // Excel/Sheets BOM
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        if (ch === "\n") line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      fields.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      fields.push(field);
      records.push({ line: recordLine, fields });
      fields = [];
      field = "";
      line++;
      recordLine = line;
    } else field += ch;
  }
  if (field !== "" || fields.length > 0) {
    fields.push(field);
    records.push({ line: recordLine, fields });
  }
  // Blank lines (e.g. the trailing newline) are not records.
  return records.filter((r) => r.fields.some((f) => f.trim() !== ""));
}

/**
 * The export's "Last Activity Date" is either US-style M/D/YYYY or
 * "Yesterday (relative to M/D/YYYY)". Returns an ISO date, or null when
 * blank or unrecognisable (it's informational only, never worth rejecting
 * a contact over).
 */
export function parseLastActivity(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const relative = /^yesterday \(relative to (\d{1,2})\/(\d{1,2})\/(\d{4})\)$/i.exec(v);
  const absolute = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  const m = relative ?? absolute;
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2])));
  if (date.getUTCMonth() !== Number(m[1]) - 1) return null; // e.g. 2/30
  if (relative) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function parseContactsCsv(text: string): ParsedContacts {
  const records = parseCsv(text);
  const [header, ...rows] = records;
  const headerNames = header?.fields.map((f) => f.trim().toLowerCase()) ?? [];
  if (EXPECTED_HEADER.some((name, i) => headerNames[i] !== name)) {
    throw new Error(
      `Unexpected CSV header. Expected: ${EXPECTED_HEADER.join(",")} - got: ${header?.fields.join(",") ?? "(empty file)"}`,
    );
  }

  const contacts: ContactRow[] = [];
  const rejected: RejectedRow[] = [];
  const duplicates: ParsedContacts["duplicates"] = [];
  const seen = new Map<string, number>();

  for (const { line, fields } of rows) {
    const [first = "", last = "", rawPhone = "", lastActivity = "", notes = ""] = fields;
    const raw = fields.join(",");
    // Only an explicit international number is trusted here. normalizePhone
    // would read a bare "0170 ..." as German, which is right for a Berlin
    // customer typing their own number but a guess for an exported contact.
    if (!rawPhone.trim().startsWith("+") && !rawPhone.trim().startsWith("00")) {
      rejected.push({ line, raw, reason: "phone has no international prefix (+...)" });
      continue;
    }
    const phone = normalizePhone(rawPhone);
    if (!isValidPhone(phone)) {
      rejected.push({ line, raw, reason: `not a valid phone number: "${rawPhone}"` });
      continue;
    }
    const firstSeenLine = seen.get(phone);
    if (firstSeenLine !== undefined) {
      duplicates.push({ line, phone, firstSeenLine });
      continue;
    }
    seen.set(phone, line);

    const name = `${first.trim()} ${last.trim()}`.trim().replace(/\s+/g, " ");
    contacts.push({
      line,
      phone,
      name: name || NAMELESS_CONTACT_NAME,
      lastActivityOn: parseLastActivity(lastActivity),
      notes: notes.trim() || null,
    });
  }

  return { contacts, rejected, duplicates };
}

/** The staff-only note stored on the customer row (`customers.staff_notes`). */
export function staffNotesFor(contact: ContactRow, importedOn: string): string {
  return [
    `Imported from WhatsApp contacts on ${importedOn}.`,
    contact.lastActivityOn ? `Last WhatsApp activity: ${contact.lastActivityOn}.` : null,
    contact.notes,
  ]
    .filter(Boolean)
    .join(" ");
}

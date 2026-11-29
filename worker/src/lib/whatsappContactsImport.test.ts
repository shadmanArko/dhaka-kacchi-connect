import { describe, expect, it } from "bun:test";
import {
  NAMELESS_CONTACT_NAME,
  parseContactsCsv,
  parseCsv,
  parseLastActivity,
  staffNotesFor,
} from "./whatsappContactsImport";

const HEADER = "First Name,Last Name,Phone Number,Last Activity Date,Notes\n";

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, embedded commas and newlines", () => {
    const rows = parseCsv('a,"b, c","say ""hi"""\n"multi\nline",x,\n');
    expect(rows.map((r) => r.fields)).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["multi\nline", "x", ""],
    ]);
    expect(rows.map((r) => r.line)).toEqual([1, 2]);
  });

  it("ignores a BOM, CRLF line endings and blank lines", () => {
    expect(parseCsv("\uFEFFa,b\r\n\r\nc,d").map((r) => r.fields)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
});

describe("parseLastActivity", () => {
  it("reads M/D/YYYY", () => {
    expect(parseLastActivity("11/7/2026")).toBe("2026-11-07");
    expect(parseLastActivity("9/10/2026")).toBe("2026-09-10");
  });
  it("resolves 'Yesterday (relative to ...)' to the day before", () => {
    expect(parseLastActivity("Yesterday (relative to 11/22/2026)")).toBe("2026-11-21");
    expect(parseLastActivity("Yesterday (relative to 3/1/2026)")).toBe("2026-02-28");
  });
  it("returns null for blank or unrecognised values instead of guessing", () => {
    expect(parseLastActivity("")).toBeNull();
    expect(parseLastActivity("last week")).toBeNull();
    expect(parseLastActivity("2/30/2026")).toBeNull();
  });
});

describe("parseContactsCsv", () => {
  it("normalises phones to E.164 and builds display names", () => {
    const { contacts, rejected } = parseContactsCsv(
      HEADER +
        "Ada,Lovelace,+49 15510 000001,,\n" +
        "Grace,,+880 1500-000002,Yesterday (relative to 11/22/2026),\n" +
        ",,+49 163 0000003,9/10/2026,No name set on WhatsApp\n",
    );
    expect(rejected).toEqual([]);
    expect(contacts).toEqual([
      { line: 2, phone: "+4915510000001", name: "Ada Lovelace", lastActivityOn: null, notes: null },
      {
        line: 3,
        phone: "+8801500000002",
        name: "Grace",
        lastActivityOn: "2026-11-21",
        notes: null,
      },
      {
        line: 4,
        phone: "+491630000003",
        name: NAMELESS_CONTACT_NAME,
        lastActivityOn: "2026-09-10",
        notes: "No name set on WhatsApp",
      },
    ]);
  });

  it("keeps quoted notes with commas intact", () => {
    const { contacts } = parseContactsCsv(
      HEADER + 'X,,+49 176 00000004,7/1/2026,"Business (""Other""), closed today"\n',
    );
    expect(contacts[0].notes).toBe('Business ("Other"), closed today');
  });

  it("rejects numbers without an international prefix or that aren't valid", () => {
    const { contacts, rejected } = parseContactsCsv(
      HEADER + "A,,0170 1234567,,\nB,,+12,,\nC,,,,\n",
    );
    expect(contacts).toEqual([]);
    expect(rejected.map((r) => r.line)).toEqual([2, 3, 4]);
  });

  it("keeps the first of two rows with the same number, however it's formatted", () => {
    const { contacts, duplicates } = parseContactsCsv(
      HEADER + "A,,+49 176 1234567,,\nB,,0049 176 123 4567,,\n",
    );
    expect(contacts.map((c) => c.name)).toEqual(["A"]);
    expect(duplicates).toEqual([{ line: 3, phone: "+491761234567", firstSeenLine: 2 }]);
  });

  it("refuses a file with the wrong columns rather than importing garbage", () => {
    expect(() => parseContactsCsv("Name,Phone\nA,+491761234567\n")).toThrow(
      /Unexpected CSV header/,
    );
  });
});

describe("staffNotesFor", () => {
  it("records provenance, last activity and the original note", () => {
    const note = staffNotesFor(
      { line: 2, phone: "+1", name: "x", lastActivityOn: "2026-11-21", notes: "Saved by Arko" },
      "2026-11-29",
    );
    expect(note).toBe(
      "Imported from WhatsApp contacts on 2026-11-29. Last WhatsApp activity: 2026-11-21. Saved by Arko",
    );
  });
});

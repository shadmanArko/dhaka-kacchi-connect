import { describe, expect, it } from "bun:test";
import type { AdminCustomer, AdminCustomerStats } from "@/lib/api";
import {
  arrangeCustomers,
  countByView,
  matchesQuery,
  relativeDay,
  whatsAppChatLink,
} from "./adminCustomers";

// Made-up people and numbers only - never real customer data.
function customer(
  name: string,
  overrides: Partial<AdminCustomer> = {},
  stats: Partial<AdminCustomerStats> = {},
): AdminCustomer {
  return {
    id: `cust_${name}`,
    name,
    phone: "+491510000000",
    email: null,
    hasLogin: false,
    source: "whatsapp_import",
    customerSince: "2026-11-29T10:00:00.000Z",
    signedUpAt: null,
    stats: {
      orderCount: 0,
      cancelledCount: 0,
      lifetimeValueCents: 0,
      averageOrderCents: null,
      firstOrderDate: null,
      lastOrderDate: null,
      nextOrderDate: null,
      segment: "no_orders",
      ...stats,
    },
    ...overrides,
  };
}

const ada = customer(
  "Ada",
  { hasLogin: true, source: "self_signup", email: "ada@example.com", phone: "+4917612345678" },
  { orderCount: 3, lifetimeValueCents: 9000, lastOrderDate: "2026-11-21", segment: "repeat" },
);
const bo = customer(
  "Bo",
  { customerSince: "2026-11-30T10:00:00.000Z" },
  { orderCount: 1, lifetimeValueCents: 3000, nextOrderDate: "2026-12-05", segment: "new" },
);
const cy = customer(
  "Cy",
  {},
  { orderCount: 1, lifetimeValueCents: 4500, lastOrderDate: "2026-07-04", segment: "lapsed" },
);
const dee = customer("dee");

describe("matchesQuery", () => {
  it("finds by name or email, case-insensitively", () => {
    expect(matchesQuery(ada, "ADA")).toBe(true);
    expect(matchesQuery(ada, "example.com")).toBe(true);
    expect(matchesQuery(ada, "zed")).toBe(false);
  });

  it("finds a phone however the number is typed", () => {
    expect(matchesQuery(ada, "+49 176 1234")).toBe(true);
    expect(matchesQuery(ada, "0176 1234")).toBe(true);
    expect(matchesQuery(ada, "5678")).toBe(true);
  });

  it("ignores too-short digit fragments instead of matching everyone", () => {
    expect(matchesQuery(ada, "17")).toBe(false);
  });
});

describe("arrangeCustomers", () => {
  const all = [dee, cy, bo, ada];

  it("puts upcoming and recent orders first, people without orders last", () => {
    const names = arrangeCustomers(all, { view: "all", query: "", sort: "recent_order" }).map(
      (c) => c.name,
    );
    expect(names).toEqual(["Bo", "Ada", "Cy", "dee"]);
  });

  it("sorts by spend, order count, newest and name", () => {
    const by = (sort: Parameters<typeof arrangeCustomers>[1]["sort"]) =>
      arrangeCustomers(all, { view: "all", query: "", sort }).map((c) => c.name);
    expect(by("spent")).toEqual(["Ada", "Cy", "Bo", "dee"]);
    expect(by("orders")).toEqual(["Ada", "Bo", "Cy", "dee"]);
    expect(by("newest")[0]).toBe("Bo");
    expect(by("name")).toEqual(["Ada", "Bo", "Cy", "dee"]);
  });

  it("filters by view and search together", () => {
    expect(
      arrangeCustomers(all, { view: "no_login", query: "", sort: "name" }).map((c) => c.name),
    ).toEqual(["Bo", "Cy", "dee"]);
    expect(
      arrangeCustomers(all, { view: "no_login", query: "cy", sort: "name" }).map((c) => c.name),
    ).toEqual(["Cy"]);
  });

  it("does not reorder the array it was given", () => {
    const input = [dee, ada];
    arrangeCustomers(input, { view: "all", query: "", sort: "name" });
    expect(input.map((c) => c.name)).toEqual(["dee", "Ada"]);
  });
});

describe("countByView", () => {
  it("counts every tile", () => {
    expect(countByView([dee, cy, bo, ada])).toEqual({
      all: 4,
      has_login: 1,
      no_login: 3,
      repeat: 1,
      lapsed: 1,
      no_orders: 1,
    });
  });
});

describe("relativeDay", () => {
  const today = "2026-11-29";
  it("says today, days, weeks and months, both directions", () => {
    expect(relativeDay(today, today)).toBe("today");
    expect(relativeDay("2026-11-28", today)).toBe("1 day ago");
    expect(relativeDay("2026-12-05", today)).toBe("in 6 days");
    expect(relativeDay("2026-11-08", today)).toBe("3 weeks ago");
    expect(relativeDay("2026-07-04", today)).toBe("5 months ago");
  });
});

describe("whatsAppChatLink", () => {
  it("uses digits only", () => {
    expect(whatsAppChatLink("+49 176 1234")).toBe("https://wa.me/491761234");
  });
});

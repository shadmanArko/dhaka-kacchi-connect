/**
 * Display rules for the admin Customers page - search, filters, sorting and
 * labels - kept out of the component so they're unit-tested. What a segment
 * MEANS is decided by the worker (worker/src/lib/customerInsights.ts); this
 * file only names and arranges what the API returns.
 */
import type { AdminCustomer, CustomerSegment } from "@/lib/api";

export type CustomerView = "all" | "has_login" | "no_login" | "repeat" | "lapsed" | "no_orders";
export type CustomerSort = "recent_order" | "spent" | "orders" | "newest" | "name";

export const SEGMENT_LABEL: Record<CustomerSegment, string> = {
  no_orders: "No orders on record",
  new: "New",
  repeat: "Repeat",
  lapsed: "Lapsed",
};

export const SOURCE_LABEL: Record<AdminCustomer["source"], string> = {
  self_signup: "Signed up on the website",
  staff: "Added by staff (phone/WhatsApp order)",
  whatsapp_import: "Imported from WhatsApp contacts",
};

export const SORT_LABEL: Record<CustomerSort, string> = {
  recent_order: "Most recent order",
  spent: "Total spent",
  orders: "Number of orders",
  newest: "Newest customer",
  name: "Name (A–Z)",
};

export function matchesView(c: AdminCustomer, view: CustomerView): boolean {
  switch (view) {
    case "all":
      return true;
    case "has_login":
      return c.hasLogin;
    case "no_login":
      return !c.hasLogin;
    default:
      return c.stats.segment === view;
  }
}

/** Name, email, or phone. A phone query matches on digits, so "0176 123",
 * "+49176123" and "176123" all find "+49176123…". */
export function matchesQuery(c: AdminCustomer, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (c.name.toLowerCase().includes(q) || c.email?.toLowerCase().includes(q)) return true;
  const digits = q.replace(/\D/g, "");
  if (digits.length < 3) return false;
  const phoneDigits = c.phone.replace(/\D/g, "");
  return phoneDigits.includes(digits) || phoneDigits.includes(digits.replace(/^0+/, ""));
}

/** The customer's most relevant order date: the upcoming one if there is
 * one, otherwise the last delivered. */
export function latestActivity(c: AdminCustomer): string | null {
  return c.stats.nextOrderDate ?? c.stats.lastOrderDate;
}

/** Customers with nothing to sort by (no orders) always go last, whatever
 * the sort - an empty value is never "the most recent". */
function compare(a: AdminCustomer, b: AdminCustomer, sort: CustomerSort): number {
  switch (sort) {
    case "recent_order": {
      const x = latestActivity(a);
      const y = latestActivity(b);
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return y.localeCompare(x);
    }
    case "spent":
      return b.stats.lifetimeValueCents - a.stats.lifetimeValueCents;
    case "orders":
      return b.stats.orderCount - a.stats.orderCount;
    case "newest":
      return b.customerSince.localeCompare(a.customerSince);
    case "name":
      return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  }
}

export function arrangeCustomers(
  customers: readonly AdminCustomer[],
  { view, query, sort }: { view: CustomerView; query: string; sort: CustomerSort },
): AdminCustomer[] {
  return customers
    .filter((c) => matchesView(c, view) && matchesQuery(c, query))
    .sort((a, b) => compare(a, b, sort) || a.name.localeCompare(b.name));
}

export function countByView(customers: readonly AdminCustomer[]): Record<CustomerView, number> {
  const views: CustomerView[] = ["all", "has_login", "no_login", "repeat", "lapsed", "no_orders"];
  return Object.fromEntries(
    views.map((v) => [v, customers.filter((c) => matchesView(c, v)).length]),
  ) as Record<CustomerView, number>;
}

/** "today", "in 6 days", "3 weeks ago", "4 months ago" - both dates YYYY-MM-DD. */
export function relativeDay(isoDate: string, today: string): string {
  const days = Math.round(
    (Date.parse(`${isoDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
  if (days === 0) return "today";
  const n = Math.abs(days);
  const [value, unit] =
    n < 14 ? [n, "day"] : n < 60 ? [Math.round(n / 7), "week"] : [Math.round(n / 30), "month"];
  const phrase = `${value} ${unit}${value === 1 ? "" : "s"}`;
  return days > 0 ? `in ${phrase}` : `${phrase} ago`;
}

/** A wa.me link straight to this customer's chat (digits only, no "+"). */
export function whatsAppChatLink(phone: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "")}`;
}

/** Today's date in the admin's own timezone, YYYY-MM-DD. */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

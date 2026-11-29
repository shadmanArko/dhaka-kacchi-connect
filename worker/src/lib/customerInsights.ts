/**
 * Per-customer order statistics and segments for the admin Customers page -
 * pure functions, no database, no HTTP, so every rule here is unit-tested.
 *
 * Money goes through orders.ts's totalCents(), the one place an order total is
 * computed, so a customer's "total spent" can never disagree with the order
 * list. Cancelled orders are left out of every number (they were never paid),
 * but still appear in the customer's order history.
 */
import { totalCents, type OrderRecord, type OrderStatus } from "./orders";

/** The order fields the statistics need - deliberately not the whole record,
 * so the all-customers list can be computed from a light query. */
export type OrderSummary = Pick<
  OrderRecord,
  "status" | "deliveryDate" | "subtotalCents" | "deliveryFeeCents" | "discountCents"
>;

/** A customer whose last order is older than this, with nothing upcoming, is
 * "lapsed" - worth a personal "we miss you" message. Delivery is weekly, so
 * 60 days is roughly eight missed Saturdays. */
export const LAPSED_AFTER_DAYS = 60;

/**
 * - no_orders: nothing on record (WhatsApp-era orders placed before this
 *   system existed don't count - hence "on record", not "never ordered")
 * - new:       exactly one order, recent
 * - repeat:    two or more orders, recent
 * - lapsed:    has ordered, but not within LAPSED_AFTER_DAYS and nothing upcoming
 */
export type CustomerSegment = "no_orders" | "new" | "repeat" | "lapsed";

export type CustomerStats = {
  orderCount: number; // excludes cancelled
  cancelledCount: number;
  lifetimeValueCents: number;
  averageOrderCents: number | null; // null when there are no orders
  firstOrderDate: string | null; // delivery dates, YYYY-MM-DD
  lastOrderDate: string | null; // most recent past-or-today delivery
  nextOrderDate: string | null; // earliest delivery after today, if any
  segment: CustomerSegment;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS,
  );
}

/** `today` is Berlin's date (dates.ts todayIsoDate) - an order delivered
 * today counts as the last order, not an upcoming one. */
export function customerStats(orders: readonly OrderSummary[], today: string): CustomerStats {
  const live = orders.filter((o) => o.status !== "cancelled");
  const dates = live.map((o) => o.deliveryDate).sort();
  const past = dates.filter((d) => d <= today);
  const future = dates.filter((d) => d > today);
  const lifetimeValueCents = live.reduce((sum, o) => sum + totalCents(o), 0);

  const lastOrderDate = past.at(-1) ?? null;
  const nextOrderDate = future[0] ?? null;

  let segment: CustomerSegment;
  if (live.length === 0) segment = "no_orders";
  else if (
    !nextOrderDate &&
    lastOrderDate !== null &&
    daysBetween(lastOrderDate, today) > LAPSED_AFTER_DAYS
  )
    segment = "lapsed";
  else segment = live.length === 1 ? "new" : "repeat";

  return {
    orderCount: live.length,
    cancelledCount: orders.length - live.length,
    lifetimeValueCents,
    averageOrderCents: live.length > 0 ? Math.round(lifetimeValueCents / live.length) : null,
    firstOrderDate: dates[0] ?? null,
    lastOrderDate,
    nextOrderDate,
    segment,
  };
}

/** What this customer orders most, by total quantity across non-cancelled
 * orders - "usually takes 2 regular + borhani" at a glance. Ties keep
 * alphabetical order so the list is stable between page loads. */
export function favouriteItems(
  orders: readonly { status: OrderStatus; items: readonly { name: string; quantity: number }[] }[],
  limit = 3,
): { name: string; quantity: number }[] {
  const totals = new Map<string, number>();
  for (const order of orders) {
    if (order.status === "cancelled") continue;
    for (const item of order.items)
      totals.set(item.name, (totals.get(item.name) ?? 0) + item.quantity);
  }
  return [...totals.entries()]
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name))
    .slice(0, limit);
}

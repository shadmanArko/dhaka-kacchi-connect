import { describe, expect, it } from "bun:test";
import {
  customerStats,
  favouriteItems,
  LAPSED_AFTER_DAYS,
  type OrderSummary,
} from "./customerInsights";

const TODAY = "2026-11-29";

function order(
  deliveryDate: string,
  totalEuro: number,
  status: OrderSummary["status"] = "delivered",
): OrderSummary {
  return {
    status,
    deliveryDate,
    subtotalCents: totalEuro * 100,
    deliveryFeeCents: 0,
    discountCents: 0,
  };
}

describe("customerStats", () => {
  it("reports no orders for someone only known from WhatsApp", () => {
    expect(customerStats([], TODAY)).toEqual({
      orderCount: 0,
      cancelledCount: 0,
      lifetimeValueCents: 0,
      averageOrderCents: null,
      firstOrderDate: null,
      lastOrderDate: null,
      nextOrderDate: null,
      segment: "no_orders",
    });
  });

  it("uses the same total as the order list: subtotal + delivery fee - discount", () => {
    const stats = customerStats(
      [
        {
          status: "delivered",
          deliveryDate: "2026-11-21",
          subtotalCents: 3000,
          deliveryFeeCents: 500,
          discountCents: 200,
        },
      ],
      TODAY,
    );
    expect(stats.lifetimeValueCents).toBe(3300);
    expect(stats.averageOrderCents).toBe(3300);
  });

  it("leaves cancelled orders out of every number but counts them", () => {
    const stats = customerStats(
      [order("2026-11-21", 30), order("2026-11-28", 45, "cancelled")],
      TODAY,
    );
    expect(stats.orderCount).toBe(1);
    expect(stats.cancelledCount).toBe(1);
    expect(stats.lifetimeValueCents).toBe(3000);
    expect(stats.lastOrderDate).toBe("2026-11-21");
  });

  it("splits past and upcoming deliveries - today counts as past", () => {
    const stats = customerStats(
      [order("2026-10-03", 30), order(TODAY, 30), order("2026-12-05", 30), order("2026-12-12", 30)],
      TODAY,
    );
    expect(stats.firstOrderDate).toBe("2026-10-03");
    expect(stats.lastOrderDate).toBe(TODAY);
    expect(stats.nextOrderDate).toBe("2026-12-05");
    expect(stats.averageOrderCents).toBe(3000);
  });

  it("segments: new, repeat, lapsed", () => {
    expect(customerStats([order("2026-11-21", 30)], TODAY).segment).toBe("new");
    expect(customerStats([order("2026-11-14", 30), order("2026-11-21", 30)], TODAY).segment).toBe(
      "repeat",
    );

    const longAgo = "2026-08-01"; // well over LAPSED_AFTER_DAYS before TODAY
    expect(LAPSED_AFTER_DAYS).toBe(60);
    expect(customerStats([order(longAgo, 30), order("2026-08-08", 30)], TODAY).segment).toBe(
      "lapsed",
    );
  });

  it("is not lapsed exactly at the threshold, or with an order coming up", () => {
    expect(customerStats([order("2026-09-30", 30)], TODAY).segment).toBe("new"); // 60 days
    expect(customerStats([order("2026-09-29", 30)], TODAY).segment).toBe("lapsed"); // 61 days
    expect(customerStats([order("2026-08-01", 30), order("2026-12-05", 30)], TODAY).segment).toBe(
      "repeat",
    );
  });

  it("an only-upcoming first order is a new customer with no past order yet", () => {
    const stats = customerStats([order("2026-12-05", 30)], TODAY);
    expect(stats).toMatchObject({
      segment: "new",
      lastOrderDate: null,
      nextOrderDate: "2026-12-05",
    });
  });
});

describe("favouriteItems", () => {
  it("adds quantities across non-cancelled orders, most first, ties alphabetical", () => {
    const orders = [
      {
        status: "delivered" as const,
        items: [
          { name: "Regular box", quantity: 2 },
          { name: "Borhani", quantity: 1 },
        ],
      },
      {
        status: "delivered" as const,
        items: [
          { name: "Regular box", quantity: 1 },
          { name: "Aloo", quantity: 1 },
        ],
      },
      { status: "cancelled" as const, items: [{ name: "Borhani", quantity: 10 }] },
    ];
    expect(favouriteItems(orders)).toEqual([
      { name: "Regular box", quantity: 3 },
      { name: "Aloo", quantity: 1 },
      { name: "Borhani", quantity: 1 },
    ]);
    expect(favouriteItems(orders, 1)).toEqual([{ name: "Regular box", quantity: 3 }]);
    expect(favouriteItems([])).toEqual([]);
  });
});

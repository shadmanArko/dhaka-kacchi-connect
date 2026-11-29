import type { OrderStatus } from "@/lib/api";

/** Badge colour per order status - shared by the Orders table and the order
 * history on a customer's panel, so a status always looks the same. (Its own
 * file because a component file that also exports constants breaks React
 * fast refresh.) */
export const STATUS_VARIANT: Record<
  OrderStatus,
  "secondary" | "default" | "outline" | "destructive"
> = {
  received: "secondary",
  confirmed: "default",
  delivered: "outline",
  cancelled: "destructive",
};

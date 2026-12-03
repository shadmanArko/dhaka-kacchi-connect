/**
 * Zod schemas for every /v1 endpoint. One definition per shape, used for
 * BOTH runtime request validation and the generated OpenAPI document
 * (GET /doc) - a future app (or an AI coding agent building one) generates
 * a typed client straight from that document instead of hand-reading route
 * code, and there is no separate API reference to keep in sync by hand.
 */
import { z } from "@hono/zod-openapi";
import { isE164 } from "./lib/auth";
import { dateOfBirthError } from "./lib/dateOfBirth";
import { normalizePhone } from "./lib/phone";

export const MenuItemSchema = z
  .object({
    sku: z.string().openapi({ example: "kacchi_taster" }),
    name: z.string().openapi({ example: "Mutton Kacchi Biryani — Taster Box (750 ml)" }),
    priceCents: z.number().int().openapi({ example: 999 }),
    description: z.string().openapi({ example: "1 piece of mutton, 1 whole potato, fresh salad." }),
  })
  .openapi("MenuItem");

/** Trims BEFORE checking length, so a field containing only spaces is
 * rejected with a clear message instead of passing as non-empty and being
 * stored (or failing later) as "". Max lengths stop absurd payloads. */
const trimmedString = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} is too long (max ${max} characters).`);

export const DeliveryAddressSchema = z
  .object({
    street: trimmedString("Street", 100).openapi({ example: "Alexanderstraße" }),
    houseNumber: trimmedString("House number", 20).openapi({ example: "1" }),
    postalCode: z
      .string()
      .trim()
      .regex(/^\d{5}$/, "Postal code must be a 5-digit German PLZ.")
      .openapi({ example: "10178" }),
    city: trimmedString("City", 60).openapi({ example: "Berlin" }),
  })
  .openapi("DeliveryAddress");

export const DeliveryQuoteDeliverableSchema = z
  .object({
    ok: z.literal(true),
    deliverable: z.literal(true),
    feeCents: z.number().int(),
    distanceKm: z.number(),
    lat: z.number(),
    lng: z.number(),
    resolvedAddress: z.string(),
  })
  .openapi("DeliveryQuoteDeliverable");

export const DeliveryQuoteNotDeliverableSchema = z
  .object({
    ok: z.literal(true),
    deliverable: z.literal(false),
    reason: z.enum(["outside_berlin", "too_far", "address_not_found"]),
    distanceKm: z.number().optional(),
  })
  .openapi("DeliveryQuoteNotDeliverable");

export const DeliveryQuoteResponseSchema = z
  .union([DeliveryQuoteDeliverableSchema, DeliveryQuoteNotDeliverableSchema])
  .openapi("DeliveryQuoteResponse");

// Lightweight, postal-code-only variant of the above - used by the order
// page's live-as-you-type check (no button). No lat/lng/resolvedAddress:
// those need a full street address, which this endpoint never collects.
export const PostalCodeCheckQuerySchema = z
  .object({
    postalCode: z
      .string()
      .regex(/^\d{5}$/, "Postal code must be a 5-digit German PLZ.")
      .openapi({ example: "10178" }),
  })
  .openapi("PostalCodeCheckQuery");

export const PostalCodeCheckDeliverableSchema = z
  .object({
    ok: z.literal(true),
    deliverable: z.literal(true),
    feeCents: z.number().int(),
    distanceKm: z.number(),
  })
  .openapi("PostalCodeCheckDeliverable");

export const PostalCodeCheckResponseSchema = z
  .union([PostalCodeCheckDeliverableSchema, DeliveryQuoteNotDeliverableSchema])
  .openapi("PostalCodeCheckResponse");

export const OrderItemInputSchema = z
  .object({
    sku: z.string().min(1),
    quantity: z.number().int().positive(),
  })
  .openapi("OrderItemInput");

export const OrderInputSchema = z
  .object({
    items: z.array(OrderItemInputSchema).min(1),
    deliveryDate: z
      .string()
      .openapi({ example: "2026-09-12", description: "YYYY-MM-DD, must be a valid Saturday" }),
    fulfillmentType: z.enum(["pickup", "delivery"]),
    address: DeliveryAddressSchema.optional().openapi({
      description: "Required when fulfillmentType is 'delivery'",
    }),
    // customerEmail/customerPhone are deliberately absent - every order
    // requires a logged-in account (see authMiddleware.ts), and the server
    // always takes the locked email/phone from that account, never the
    // request body.
    customerName: trimmedString("Name", 100),
    notes: z.string().trim().max(1000, "Notes are too long (max 1000 characters).").optional(),
  })
  .openapi("OrderInput");

export const OrderResultSchema = z
  .object({
    orderId: z.string().openapi({ example: "ord_2f2db69b-a757-4f0d-9ff8-33eee670647f" }),
    deliveryDate: z.string(),
    fulfillmentType: z.enum(["pickup", "delivery"]),
    // Echoed back so the confirmation screen can show the address the food is
    // actually going to - the last moment a typo is still catchable. Null for
    // pickup, which carries no address.
    address: DeliveryAddressSchema.nullable(),
    distanceKm: z.number().nullable(),
    subtotalCents: z.number().int(),
    deliveryFeeCents: z.number().int(),
    totalCents: z.number().int(),
    paymentMethod: z.literal("cash_on_delivery"),
  })
  .openapi("OrderResult");

export const ErrorResponseSchema = z
  .object({
    error: z.string().openapi({ example: "invalid_input" }),
    message: z
      .string()
      .optional()
      .openapi({ example: "Postal code must be a 5-digit German PLZ." }),
  })
  .openapi("ErrorResponse");

// --- Customer accounts ---------------------------------------------------

// E.164 only (e.g. "+491701234567") - required before a phone number is
// ever used as a Twilio `To` value or a rate-limit/uniqueness key, so
// differently-formatted input for the same real number is never silently
// treated as two different identifiers (see auth.ts's isE164).
export const PhoneSchema = z
  .string()
  .refine(isE164, "Phone number must be in international format, e.g. +491701234567.")
  .openapi({ example: "+491701234567" });

// Input-side phone: accepts how people actually write numbers ("0170 1234567",
// "+49 170 1234567") and normalises to E.164 before validating. PhoneSchema
// above stays strict for data we produce ourselves.
const PhoneInputSchema = z
  .string()
  .transform(normalizePhone)
  .pipe(PhoneSchema)
  .openapi({ example: "0170 1234567", description: "Any common German/international format" });

const DateOfBirthSchema = z
  .string()
  .superRefine((value, ctx) => {
    const message = dateOfBirthError(value);
    if (message) ctx.addIssue({ code: "custom", message });
  })
  .openapi({ example: "1990-05-14", description: "YYYY-MM-DD, a real past date" });

const PasswordSchema = z.string().min(8, "Password must be at least 8 characters.");

export const PublicCustomerSchema = z
  .object({
    id: z.string().openapi({ example: "cust_2f2db69b-a757-4f0d-9ff8-33eee670647f" }),
    phone: PhoneSchema,
    email: z.string().email(),
    name: z.string(),
    dateOfBirth: z.string().openapi({ example: "1990-05-14" }),
    address: DeliveryAddressSchema,
  })
  .openapi("PublicCustomer");

export const OtpChannelSchema = z.enum(["sms", "email"]);

export const RegisterInputSchema = z
  .object({
    phone: PhoneInputSchema,
    name: trimmedString("Name", 100),
    dateOfBirth: DateOfBirthSchema,
    address: DeliveryAddressSchema,
    email: z.string().trim().email().max(254),
    password: PasswordSchema,
  })
  .openapi("RegisterInput");

export const RegisterResultSchema = z
  .object({
    phone: PhoneSchema,
    expiresAt: z.string().openapi({ description: "ISO 8601 - when the OTP code expires" }),
    message: z.string(),
    channels: z
      .array(OtpChannelSchema)
      .min(1)
      .openapi({
        description:
          "Which channel(s) actually delivered the code - normally both, but may be just one " +
          "if the other failed (e.g. BerlinSMS down, or an invalid email address).",
      }),
  })
  .openapi("RegisterResult");

export const VerifyOtpInputSchema = z
  .object({
    phone: PhoneInputSchema,
    code: z
      .string()
      .length(6)
      .regex(/^\d{6}$/, "Code must be 6 digits."),
  })
  .openapi("VerifyOtpInput");

export const AuthResultSchema = z
  .object({
    token: z.string(),
    customer: PublicCustomerSchema,
  })
  .openapi("AuthResult");

export const LoginInputSchema = z
  .object({
    identifier: z.string().min(1).openapi({ description: "Phone (E.164) or email" }),
    password: z.string().min(1),
  })
  .openapi("LoginInput");

export const PasswordResetRequestInputSchema = z
  .object({
    email: z.string().email(),
  })
  .openapi("PasswordResetRequestInput");

export const PasswordResetConfirmInputSchema = z
  .object({
    token: z.string().min(1),
    newPassword: PasswordSchema,
  })
  .openapi("PasswordResetConfirmInput");

export const MeResultSchema = z
  .object({
    customer: PublicCustomerSchema,
  })
  .openapi("MeResult");

export const MessageResultSchema = z
  .object({
    message: z.string(),
  })
  .openapi("MessageResult");

// --- Marketing/behavioral events -------------------------------------------
// Fed to the sibling dhaka_kacchi_ai_harness warehouse's event_taxonomy -
// see migrations-manual/0002_events.sql. This enum is the actual gatekeeper
// on what event_name values this backend accepts; keeping it in sync with
// that repo's seeded taxonomy is a manual, cross-repo contract with nothing
// enforcing it - a known, accepted limitation.
export const EVENT_NAMES = [
  "page_view",
  "menu_view",
  "product_view",
  "add_to_cart",
  "begin_checkout",
  "purchase",
  "coupon_used",
  "social_click",
  "contact",
  "newsletter_signup",
] as const;

export const EventInputSchema = z
  .object({
    eventName: z.enum(EVENT_NAMES),
    anonymousId: z.string().max(200).optional(),
    sessionId: z.string().max(200).optional(),
    orderId: z.string().max(200).optional(),
    // Size-capped, not schema-validated per event_name: keeping this loose
    // is what lets the taxonomy (in a different repo/language) evolve
    // without a matching code change here every time. The size cap is what
    // stands in for that missing per-event-name validation, so an
    // unauthenticated caller can't post an arbitrarily large jsonb blob.
    properties: z
      .record(z.string(), z.unknown())
      .refine((v) => JSON.stringify(v).length <= 4000, "properties is too large.")
      .optional(),
  })
  .openapi("EventInput");

export const EventResultSchema = z
  .object({
    id: z.string().openapi({ example: "evt_2f2db69b-a757-4f0d-9ff8-33eee670647f" }),
  })
  .openapi("EventResult");

// --- Admin panel ----------------------------------------------------------
// A completely separate identity/schema space from the customer schemas
// above - never shares a type with PublicCustomer/AuthResult/etc., so an
// admin and a customer token/record can never be confused for one another.

const OrderStatusSchema = z.enum(["received", "confirmed", "delivered", "cancelled"]);

// A customer looking at their OWN order history. Deliberately narrower than
// AdminOrderSchema: no customerName/Email/Phone (they are the customer), no
// createdBy (an internal distinction), no address lat/lng. discountReason IS
// included - it's their own discount and they should be able to see why.
export const CustomerOrderItemSchema = z
  .object({
    sku: z.string(),
    name: z.string(),
    unitPriceCents: z.number().int(),
    quantity: z.number().int(),
  })
  .openapi("CustomerOrderItem");

export const CustomerOrderSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    deliveryDate: z.string(),
    fulfillmentType: z.enum(["pickup", "delivery"]),
    address: DeliveryAddressSchema.nullable(),
    distanceKm: z.number().nullable(),
    subtotalCents: z.number().int(),
    deliveryFeeCents: z.number().int(),
    discountCents: z.number().int(),
    discountReason: z.string().nullable(),
    totalCents: z.number().int(),
    status: OrderStatusSchema,
    notes: z.string().nullable(),
    items: z.array(CustomerOrderItemSchema),
  })
  .openapi("CustomerOrder");

export const CustomerOrderListResponseSchema = z
  .object({
    orders: z.array(CustomerOrderSchema),
  })
  .openapi("CustomerOrderListResponse");

export const CustomerOrderResultSchema = z
  .object({
    order: CustomerOrderSchema,
  })
  .openapi("CustomerOrderResult");

export const AdminLoginInputSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(1),
  })
  .openapi("AdminLoginInput");

export const AdminUserSchema = z
  .object({
    id: z.string().openapi({ example: "adm_2f2db69b-a757-4f0d-9ff8-33eee670647f" }),
    email: z.string().email(),
    name: z.string(),
  })
  .openapi("AdminUser");

export const AdminAuthResultSchema = z
  .object({
    token: z.string(),
    adminUser: AdminUserSchema,
  })
  .openapi("AdminAuthResult");

export const AdminMeResultSchema = z
  .object({
    adminUser: AdminUserSchema,
  })
  .openapi("AdminMeResult");

export const AdminOrderItemSchema = z
  .object({
    sku: z.string(),
    name: z.string(),
    unitPriceCents: z.number().int(),
    quantity: z.number().int(),
  })
  .openapi("AdminOrderItem");

// The admin-facing order shape - a superset of the public OrderResultSchema
// (also exposes status/discount/createdBy/full item list/customer contact
// info, none of which the public API needs to hand back to the customer
// who already knows their own details).
export const AdminOrderSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    deliveryDate: z.string(),
    fulfillmentType: z.enum(["pickup", "delivery"]),
    address: DeliveryAddressSchema.nullable(),
    distanceKm: z.number().nullable(),
    deliveryFeeCents: z.number().int(),
    customerId: z.string(),
    customerName: z.string(),
    customerEmail: z.string(),
    customerPhone: z.string(),
    notes: z.string().nullable(),
    subtotalCents: z.number().int(),
    discountCents: z.number().int(),
    discountReason: z.string().nullable(),
    totalCents: z.number().int(),
    status: OrderStatusSchema,
    createdBy: z.enum(["customer", "staff"]),
    items: z.array(AdminOrderItemSchema),
  })
  .openapi("AdminOrder");

export const AdminOrderListQuerySchema = z
  .object({
    deliveryDate: z.string().optional().openapi({ description: "YYYY-MM-DD, exact match" }),
    status: OrderStatusSchema.optional(),
    search: z.string().optional().openapi({ description: "Matches customer name or phone" }),
  })
  .openapi("AdminOrderListQuery");

export const AdminOrderListResponseSchema = z
  .object({
    orders: z.array(AdminOrderSchema),
  })
  .openapi("AdminOrderListResponse");

export const AdminOrderResultSchema = z
  .object({
    order: AdminOrderSchema,
  })
  .openapi("AdminOrderResult");

export const AdminCustomerSearchQuerySchema = z
  .object({
    identifier: z.string().min(1).openapi({ description: "Phone (E.164) or email, exact match" }),
  })
  .openapi("AdminCustomerSearchQuery");

export const AdminCustomerSearchResultSchema = z
  .object({
    customer: PublicCustomerSchema.nullable(),
  })
  .openapi("AdminCustomerSearchResult");

// --- Admin: Customers page -------------------------------------------------
// Placeholder values (the "@staff.dhakakacchi.internal" email, 1970-01-01,
// the "N/A" address) are returned as null, never as data - staff should see
// "unknown", not a fake address. Password hashes, lockout counters and
// session data are never part of these shapes.

const AdminCustomerStatsSchema = z
  .object({
    orderCount: z.number().int().openapi({ description: "Non-cancelled orders" }),
    cancelledCount: z.number().int(),
    lifetimeValueCents: z
      .number()
      .int()
      .openapi({ description: "Sum of non-cancelled order totals" }),
    averageOrderCents: z.number().int().nullable(),
    firstOrderDate: z.string().nullable().openapi({ description: "YYYY-MM-DD delivery date" }),
    lastOrderDate: z
      .string()
      .nullable()
      .openapi({ description: "Most recent delivery up to today" }),
    nextOrderDate: z.string().nullable().openapi({ description: "Earliest delivery after today" }),
    segment: z.enum(["no_orders", "new", "repeat", "lapsed"]),
  })
  .openapi("AdminCustomerStats");

export const AdminCustomerSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    phone: z.string(),
    email: z
      .string()
      .nullable()
      .openapi({ description: "Null when only a placeholder is on file" }),
    hasLogin: z
      .boolean()
      .openapi({ description: "False = known from WhatsApp/staff, not signed up yet" }),
    source: z.enum(["self_signup", "staff", "whatsapp_import"]),
    customerSince: z.string().openapi({ description: "ISO 8601 - when the row was created" }),
    signedUpAt: z.string().nullable().openapi({ description: "ISO 8601 - when they got a login" }),
    stats: AdminCustomerStatsSchema,
  })
  .openapi("AdminCustomer");

export const AdminCustomerListResultSchema = z
  .object({
    customers: z.array(AdminCustomerSchema),
    lapsedAfterDays: z.number().int(),
  })
  .openapi("AdminCustomerListResult");

export const AdminCustomerDetailSchema = AdminCustomerSchema.extend({
  dateOfBirth: z.string().nullable(),
  address: z
    .object({
      street: z.string(),
      houseNumber: z.string(),
      postalCode: z.string(),
      city: z.string(),
    })
    .nullable(),
  staffNotes: z.string().nullable(),
  favouriteItems: z.array(z.object({ name: z.string(), quantity: z.number().int() })),
}).openapi("AdminCustomerDetail");

export const AdminCustomerDetailResultSchema = z
  .object({
    customer: AdminCustomerDetailSchema,
    orders: z.array(AdminOrderSchema).openapi({ description: "Newest first, cancelled included" }),
  })
  .openapi("AdminCustomerDetailResult");

export const AdminCustomerNotesInputSchema = z
  .object({
    staffNotes: z.string().max(4000, "Notes can be at most 4000 characters.").nullable().openapi({
      description: "Staff-only; never shown to the customer. Empty or null clears it.",
    }),
  })
  .openapi("AdminCustomerNotesInput");

// Only required when the order isn't for an existing customer - staff
// realistically may not have a phone-order customer's email/DOB on hand,
// so both are optional here (a placeholder value fills the gap server-side
// - see customersRepository usage in index.ts).
export const AdminNewCustomerInputSchema = z
  .object({
    phone: PhoneInputSchema,
    name: trimmedString("Name", 100),
    email: z.string().email().optional(),
    dateOfBirth: DateOfBirthSchema.optional(),
    address: DeliveryAddressSchema.optional(),
  })
  .openapi("AdminNewCustomerInput");

export const AdminOrderInputSchema = z
  .object({
    items: z.array(OrderItemInputSchema).min(1),
    deliveryDate: z
      .string()
      .openapi({ example: "2026-09-12", description: "YYYY-MM-DD, must be a valid Saturday" }),
    fulfillmentType: z.enum(["pickup", "delivery"]),
    address: DeliveryAddressSchema.optional().openapi({
      description: "Required when fulfillmentType is 'delivery'",
    }),
    customerName: z.string().min(1),
    notes: z.string().optional(),
    // Exactly one of these two must be provided - validated in the route
    // handler, not here, since a cross-field "exactly one of" rule reads
    // more clearly as an explicit check than a zod .refine on a large object.
    existingCustomerId: z.string().optional(),
    newCustomer: AdminNewCustomerInputSchema.optional(),
  })
  .openapi("AdminOrderInput");

export const AdminDiscountInputSchema = z
  .object({
    discountCents: z.number().int().min(0),
    discountReason: z.string().optional(),
  })
  .openapi("AdminDiscountInput");

export const AdminStatusInputSchema = z
  .object({
    status: OrderStatusSchema,
  })
  .openapi("AdminStatusInput");

// Staff correcting an already-placed order - items and delivery details only.
// Deliberately excludes customerName/existingCustomerId/newCustomer: this
// endpoint never changes which customer an order belongs to, only what/when/
// where it's for (see adminUpdateOrderRoute in index.ts for the "locked once
// delivered/cancelled" rule this pairs with).
export const AdminOrderUpdateInputSchema = z
  .object({
    items: z.array(OrderItemInputSchema).min(1),
    deliveryDate: z
      .string()
      .openapi({ example: "2026-09-12", description: "YYYY-MM-DD, must be a valid Saturday" }),
    fulfillmentType: z.enum(["pickup", "delivery"]),
    address: DeliveryAddressSchema.optional().openapi({
      description: "Required when fulfillmentType is 'delivery'",
    }),
  })
  .openapi("AdminOrderUpdateInput");

// --- Reporting (read-only view over the sibling warehouse database - see
// worker/src/lib/reportingRepository.ts) ---

export const SocialPlatformSummarySchema = z
  .object({
    platform: z.string(),
    postCount: z.number().int(),
    totalLikes: z.number().int(),
    totalComments: z.number().int(),
    totalShares: z.number().int(),
    totalImpressions: z.number().int(),
    totalReach: z.number().int(),
  })
  .openapi("SocialPlatformSummary");

export const RecentSocialPostSchema = z
  .object({
    platform: z.string(),
    externalId: z.string(),
    postedAt: z.string(),
    permalink: z.string().nullable(),
    contentType: z.string().nullable(),
    caption: z.string().nullable(),
    likes: z.number().int(),
    comments: z.number().int(),
    shares: z.number().int(),
    impressions: z.number().int(),
    reach: z.number().int(),
  })
  .openapi("RecentSocialPost");

export const ChannelFunnelRowSchema = z
  .object({
    channel: z.string(),
    campaign: z.string(),
    eventName: z.string(),
    eventCount: z.number().int(),
  })
  .openapi("ChannelFunnelRow");

export const ChannelRevenueRowSchema = z
  .object({
    channel: z.string(),
    campaign: z.string(),
    purchaseEvents: z.number().int(),
    matchedOrders: z.number().int(),
    // A warehouse numeric(12,2) - passed through as a number, same
    // precision loss tradeoff as every other money value already crossing
    // this JSON boundary in this codebase (see AdminOrder's own *Cents
    // fields for the integer-cents alternative used on the app's own
    // money; this is genuinely a different repo's numeric type, not this
    // one's, so it's read as-is rather than reinvented here).
    grossRevenue: z.number(),
  })
  .openapi("ChannelRevenueRow");

export const AttributionCoverageSchema = z
  .object({
    attributed: z.number().int(),
    unattributed: z.number().int(),
  })
  .openapi("AttributionCoverage");

export const AdminReportingResultSchema = z
  .object({
    socialPlatformSummary: z.array(SocialPlatformSummarySchema),
    recentSocialPosts: z.array(RecentSocialPostSchema),
    channelFunnel: z.array(ChannelFunnelRowSchema),
    channelRevenue: z.array(ChannelRevenueRowSchema),
    attributionCoverage: AttributionCoverageSchema,
  })
  .openapi("AdminReportingResult");

// --- Analytics for the same page: followers, website (PostHog), Search Console,
// YouTube Analytics (worker/src/lib/analyticsRepository.ts). Every source is its
// own section so one unavailable table cannot blank the others. ---

const analyticsSection = <T extends z.ZodType>(data: T) =>
  z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), data }),
    z.object({ status: z.literal("unavailable") }),
  ]);

const FollowerPlatformSchema = z.object({
  platform: z.string(),
  current: z.number().int().nullable(),
  currentAt: z.string(),
  change: z.number().int().nullable(),
  since: z.string(),
  history: z.array(z.object({ day: z.string(), followers: z.number().int().nullable() })),
});

const WebAnalyticsSchema = z.object({
  daily: z.array(
    z.object({
      day: z.string(),
      pageviews: z.number().int(),
      sessions: z.number().int(),
      visitors: z.number().int(),
    }),
  ),
  totals: z.object({
    pageviews: z.number().int(),
    sessions: z.number().int(),
    avgVisitorsPerDay: z.number(),
  }),
  topPages: z.array(
    z.object({ path: z.string(), pageviews: z.number().int(), sessions: z.number().int() }),
  ),
  sources: z.array(
    z.object({
      source: z.string(),
      medium: z.string(),
      campaign: z.string(),
      sessions: z.number().int(),
    }),
  ),
  actions: z.array(
    z.object({ eventName: z.string(), events: z.number().int(), sessions: z.number().int() }),
  ),
  dataThrough: z.string().nullable(),
  builtAt: z.string().nullable(),
  isStale: z.boolean(),
});

const SearchTotalsSchema = z.object({
  clicks: z.number().int(),
  impressions: z.number().int(),
  position: z.number().nullable(),
});

const SearchRowSchema = z.object({
  label: z.string(),
  clicks: z.number().int(),
  impressions: z.number().int(),
  position: z.number().nullable(),
});

const SearchAnalyticsSchema = z.object({
  web: z.object({
    daily: z.array(
      z.object({ day: z.string(), clicks: z.number().int(), impressions: z.number().int() }),
    ),
    totals: SearchTotalsSchema,
  }),
  image: z.object({ totals: SearchTotalsSchema }),
  topQueries: z.array(SearchRowSchema),
  topPages: z.array(SearchRowSchema),
  pageCoverage: z.number().nullable(),
  dataThrough: z.string().nullable(),
  fetchedAt: z.string().nullable(),
});

const YoutubeAnalyticsSchema = z.object({
  daily: z.array(
    z.object({ day: z.string(), views: z.number().int(), watchMinutes: z.number().int() }),
  ),
  totals: z.object({
    views: z.number().int(),
    watchMinutes: z.number().int(),
    subscribersGained: z.number().int(),
    subscribersLost: z.number().int(),
  }),
  dataThrough: z.string().nullable(),
  fetchedAt: z.string().nullable(),
});

// --- Tagged links (the admin Link builder - worker/src/lib/trackedLinks.ts has
// the rules, trackedLinksRepository.ts the table) ---

export const TrackedLinkSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    label: z.string(),
    source: z.string(),
    medium: z.string(),
    campaign: z.string(),
    content: z.string(),
    destinationPath: z.string(),
    url: z.string(),
    postUrl: z.string().nullable(),
  })
  .openapi("TrackedLink");

export const TrackedLinkInputSchema = z
  .object({
    label: z.string().trim().min(2).max(100).openapi({ example: "Reel - kacchi pot" }),
    source: z.string().max(80).openapi({ example: "instagram" }),
    medium: z.string().max(40).openapi({ example: "organic_social" }),
    campaign: z.string().max(80).openapi({ example: "batch-2026-10-10" }),
    content: z.string().max(80).openapi({ example: "reel-kacchi-pot" }),
    destinationPath: z.string().max(100).optional().openapi({ example: "/" }),
  })
  .openapi("TrackedLinkInput");

export const TrackedLinkListSchema = z
  .object({ links: z.array(TrackedLinkSchema) })
  .openapi("TrackedLinkList");

export const TrackedLinkResultSchema = z
  .object({
    link: TrackedLinkSchema,
    created: z.boolean().openapi({
      description: "False when this exact link already existed and was returned unchanged.",
    }),
  })
  .openapi("TrackedLinkResult");

export const TrackedLinkPostInputSchema = z
  .object({
    postUrl: z.string().max(500).nullable().openapi({
      description: "The published post's URL, or null to clear it.",
    }),
  })
  .openapi("TrackedLinkPostInput");

const LinksAnalyticsSchema = z.object({
  coverage: z.object({
    total: z.number().int(),
    linked: z.number().int(),
    otherTagged: z.number().int(),
    referral: z.number().int(),
    direct: z.number().int(),
  }),
  links: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      source: z.string(),
      medium: z.string(),
      campaign: z.string(),
      content: z.string(),
      postUrl: z.string().nullable(),
      createdAt: z.string(),
      sessions: z.number().int(),
      purchases: z.number().int(),
      orders: z.number().int(),
      revenue: z.number(),
    }),
  ),
  totalLinks: z.number().int(),
});

export const AdminAnalyticsQuerySchema = z
  .object({
    days: z.enum(["7", "28", "90"]).optional().openapi({
      description: "Window length in Berlin days, ending today. Defaults to 28.",
    }),
  })
  .openapi("AdminAnalyticsQuery");

export const AdminAnalyticsResultSchema = z
  .object({
    days: z.union([z.literal(7), z.literal(28), z.literal(90)]),
    from: z.string(),
    to: z.string(),
    followers: analyticsSection(z.array(FollowerPlatformSchema)),
    web: analyticsSection(WebAnalyticsSchema),
    search: analyticsSection(SearchAnalyticsSchema),
    youtube: analyticsSection(YoutubeAnalyticsSchema),
    links: analyticsSection(LinksAnalyticsSchema),
  })
  .openapi("AdminAnalyticsResult");

// --- CEO cockpit (ARCHITECTURE.md section 4 - reads the sibling warehouse's
// cockpit_alert table, see worker/src/lib/cockpitRepository.ts) ---

export const AlertSeveritySchema = z.enum(["info", "warn", "critical"]);

export const CockpitAlertSchema = z
  .object({
    id: z.string(),
    agent: z.string(),
    alertKey: z.string(),
    severity: AlertSeveritySchema,
    title: z.string(),
    detail: z.string().nullable(),
    detectedAt: z.string(),
    acknowledgedAt: z.string().nullable(),
  })
  .openapi("CockpitAlert");

export const YesterdayHealthSchema = z
  .object({
    orderCount: z.number().int(),
    revenue: z.number(),
    avgOrderValue: z.number(),
    marginRatio: z.number().nullable(),
  })
  .openapi("YesterdayHealth");

export const AdminCockpitResultSchema = z
  .object({
    health: YesterdayHealthSchema,
    alerts: z.array(CockpitAlertSchema),
  })
  .openapi("AdminCockpitResult");

export const AdminAlertResolveInputSchema = z
  .object({
    resolution: z.string().min(1).max(500).optional().openapi({
      description: "Free-text note on how this was resolved. Defaults to 'manual'.",
    }),
  })
  .openapi("AdminAlertResolveInput");

// --- Post-engagement predictor (sibling dhaka_kacchi_ai_harness repo's
// predictor/ service - ml/00-problem-framing through ml/05-production for
// how the model was built, chosen, and evaluated. See
// worker/src/lib/predictorClient.ts.) ---

export const PredictPostInputSchema = z
  .object({
    platform: z.enum(["facebook", "instagram"]),
    contentType: z.string().max(50).optional().openapi({
      description: "e.g. 'video', 'reel', 'image', 'carousel'. Omit if undecided yet.",
    }),
    caption: z.string().max(5000).default(""),
    plannedPostedAt: z.string().datetime({ offset: true }).openapi({
      description: "ISO 8601 timestamp for when the post is planned to go live.",
    }),
  })
  .openapi("PredictPostInput");

export const PredictReasonSchema = z
  .object({
    feature: z.string(),
    contribution: z.number(),
  })
  .openapi("PredictReason");

export const PredictPostResultSchema = z
  .object({
    label: z.enum(["likely_below_typical", "likely_at_or_above_typical"]),
    probability: z.number(),
    threshold: z.number(),
    modelVersion: z.string(),
    topReasons: z.array(PredictReasonSchema),
  })
  .openapi("PredictPostResult");

export const SubscribeInputSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Please enter a valid email address.").max(254),
    locale: z.enum(["en", "de"]).default("en"),
    // Which form the sign-up came from, for knowing what works. Free-form but
    // short and tidy so it can't be used to stuff junk into the table.
    source: z
      .string()
      .trim()
      .max(40)
      .regex(/^[a-z0-9_-]*$/)
      .default("subscribe_page"),
    // Honeypot: a hidden field real visitors never fill. A bot that does gets
    // the normal "ok" answer and nothing is stored or sent.
    website: z.string().max(200).optional(),
  })
  .openapi("SubscribeInput");

export const UnsubscribeInputSchema = z
  .object({ token: z.string().min(20).max(200) })
  .openapi("UnsubscribeInput");

export const AdminSubscribersResultSchema = z
  .object({
    counts: z.object({ pending: z.number(), confirmed: z.number(), unsubscribed: z.number() }),
    subscribers: z.array(
      z.object({
        id: z.string(),
        email: z.string(),
        locale: z.string(),
        status: z.enum(["pending", "confirmed", "unsubscribed"]),
        source: z.string().nullable(),
        createdAt: z.string(),
        confirmedAt: z.string().nullable(),
        unsubscribedAt: z.string().nullable(),
      }),
    ),
  })
  .openapi("AdminSubscribersResult");

export const SubscribeConfirmInputSchema = z
  .object({ token: z.string().min(20).max(200) })
  .openapi("SubscribeConfirmInput");

export const OkResultSchema = z.object({ ok: z.literal(true) }).openapi("OkResult");

import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import * as Sentry from "@sentry/node";
import { config } from "./config";
import { pool, warehousePool, warehouseCockpitPool, isUniqueViolation } from "./db";
import { MENU } from "./data";
import {
  hashPassword,
  verifyPassword,
  generateOtpCode,
  hashOtpCode,
  hashesMatch,
  generateSessionToken,
  generatePasswordResetToken,
  hashToken,
  OTP_TTL_MINUTES,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_SENDS_PER_PHONE_PER_HOUR,
  OTP_MAX_SENDS_PER_PHONE_PER_DAY,
  OTP_MAX_SENDS_PER_IP_PER_HOUR,
  EVENTS_MAX_PER_IP_PER_MINUTE,
  SESSION_TTL_DAYS,
  ADMIN_SESSION_TTL_DAYS,
  PASSWORD_RESET_TTL_MINUTES,
  LOGIN_MAX_FAILED_ATTEMPTS,
  LOGIN_LOCKOUT_MINUTES,
} from "./lib/auth";
import { requireAuth, type AuthVariables } from "./lib/authMiddleware";
import { requireAdminAuth, type AdminAuthVariables } from "./lib/adminAuthMiddleware";
import { createPostgresAdminUsersRepository } from "./lib/adminUsersRepository";
import { createPostgresAdminSessionsRepository } from "./lib/adminSessionsRepository";
import { sendOtpSms } from "./lib/berlinSms";
import { normalizePhone } from "./lib/phone";
import {
  isPlaceholderEmail,
  placeholderEmailForPhone,
  PLACEHOLDER_ADDRESS,
  PLACEHOLDER_DATE_OF_BIRTH,
  toPublicCustomer,
  type CustomerAdminRecord,
  type CustomerRecord,
} from "./lib/customers";
import {
  customerStats,
  favouriteItems,
  LAPSED_AFTER_DAYS,
  type OrderSummary,
} from "./lib/customerInsights";
import { createPostgresCustomersRepository } from "./lib/customersRepository";
import {
  getAvailableDeliveryDates,
  isDeliveryDateStillOrderable,
  isValidSaturday,
  todayIsoDate,
} from "./lib/dates";
import { checkPostalCode, quoteDeliveryForAddress } from "./lib/delivery";
import {
  registerEmailNotifications,
  sendDiscountAppliedEmail,
  sendOrderUpdatedEmail,
  sendOtpEmail,
  sendPasswordResetEmail,
  sendSubscriptionConfirmationEmail,
  sendSubscriptionWelcomeEmail,
} from "./lib/email";
import { emitOrderCreated } from "./lib/orderEvents";
import { createPostgresEventsRepository } from "./lib/eventsRepository";
import { createPostgresSubscribersRepository } from "./lib/subscribersRepository";
import { createRateLimiter } from "./lib/rateLimiter";
import { OrderValidationError, priceOrder, totalCents, type OrderRecord } from "./lib/orders";
import { createPostgresOrdersRepository } from "./lib/ordersRepository";
import { createPostgresOtpRepository } from "./lib/otpRepository";
import { createPostgresPasswordResetTokensRepository } from "./lib/passwordResetTokensRepository";
import { createPostgresAnalyticsRepository } from "./lib/analyticsRepository";
import { createPostgresReportingRepository } from "./lib/reportingRepository";
import { createPostgresTrackedLinksRepository } from "./lib/trackedLinksRepository";
import { buildTrackedUrl, normalizePostUrl, normalizeTag, validateTags } from "./lib/trackedLinks";
import {
  createPostgresCockpitReadRepository,
  createPostgresCockpitWriteRepository,
} from "./lib/cockpitRepository";
import { createHttpPredictorClient, PredictorServiceError } from "./lib/predictorClient";
import { createPostgresSessionsRepository } from "./lib/sessionsRepository";
import {
  handleTelegramWebhookBody,
  registerTelegramNotifications,
  sendDiscountAppliedTelegramMessage,
  sendOrderUpdatedTelegramMessage,
  sendTelegramMessage,
  secureCompare,
} from "./lib/telegram";
import {
  AdminAlertResolveInputSchema,
  PredictPostInputSchema,
  PredictPostResultSchema,
  AdminAuthResultSchema,
  AdminCockpitResultSchema,
  AdminCustomerDetailResultSchema,
  AdminCustomerListResultSchema,
  AdminCustomerNotesInputSchema,
  AdminCustomerSearchQuerySchema,
  AdminCustomerSearchResultSchema,
  AdminDiscountInputSchema,
  AdminLoginInputSchema,
  AdminMeResultSchema,
  AdminOrderInputSchema,
  AdminOrderListQuerySchema,
  AdminOrderListResponseSchema,
  AdminOrderResultSchema,
  AdminOrderUpdateInputSchema,
  AdminAnalyticsQuerySchema,
  TrackedLinkInputSchema,
  TrackedLinkListSchema,
  TrackedLinkPostInputSchema,
  TrackedLinkResultSchema,
  AdminAnalyticsResultSchema,
  AdminReportingResultSchema,
  AdminStatusInputSchema,
  AuthResultSchema,
  DeliveryAddressSchema,
  DeliveryQuoteResponseSchema,
  ErrorResponseSchema,
  EventInputSchema,
  EventResultSchema,
  LoginInputSchema,
  MenuItemSchema,
  MeResultSchema,
  CustomerOrderListResponseSchema,
  CustomerOrderResultSchema,
  MessageResultSchema,
  OrderInputSchema,
  OrderResultSchema,
  PasswordResetConfirmInputSchema,
  PasswordResetRequestInputSchema,
  PostalCodeCheckQuerySchema,
  PostalCodeCheckResponseSchema,
  RegisterInputSchema,
  RegisterResultSchema,
  VerifyOtpInputSchema,
  SubscribeInputSchema,
  SubscribeConfirmInputSchema,
  UnsubscribeInputSchema,
  AdminSubscribersResultSchema,
  OkResultSchema,
} from "./schemas";

// Wiring, done once at startup: the concrete Postgres repositories are
// created here and handed to anything that needs to persist or react to
// orders/accounts. Route handlers below only ever see the repository
// interfaces.
const ordersRepository = createPostgresOrdersRepository(pool);
const customersRepository = createPostgresCustomersRepository(pool);
const otpRepository = createPostgresOtpRepository(pool);
const sessionsRepository = createPostgresSessionsRepository(pool);
const passwordResetTokensRepository = createPostgresPasswordResetTokensRepository(pool);
const adminUsersRepository = createPostgresAdminUsersRepository(pool);
const adminSessionsRepository = createPostgresAdminSessionsRepository(pool);
const eventsRepository = createPostgresEventsRepository(pool);
const subscribersRepository = createPostgresSubscribersRepository(pool);
// Newsletter sign-ups: 5 per IP per hour is plenty for a person and stops the
// endpoint being used to mail-bomb someone else's inbox.
const subscribeLimiter = createRateLimiter(5, 60 * 60_000);
const SUBSCRIBE_CONFIRM_TTL_DAYS = 7;
// undefined when WAREHOUSE_DATABASE_URL isn't set (local dev, most likely)
// - the reporting routes below check for this and answer 503, never crash
// at startup over an integration nothing else in this app depends on.
const reportingRepository = warehousePool
  ? createPostgresReportingRepository(warehousePool)
  : undefined;
const trackedLinksRepository = createPostgresTrackedLinksRepository(pool);
const analyticsRepository = warehousePool
  ? createPostgresAnalyticsRepository(warehousePool)
  : undefined;
// Same split-role reasoning, one level narrower: the cockpit's read side
// reuses warehousePool (warehouse_reader, SELECT-only everywhere); its
// write side (acknowledge/resolve) needs its OWN pool because
// warehouse_reader structurally cannot UPDATE anything - see db.ts's
// warehouseCockpitPool comment.
const cockpitReadRepository = warehousePool
  ? createPostgresCockpitReadRepository(warehousePool)
  : undefined;
const cockpitWriteRepository = warehouseCockpitPool
  ? createPostgresCockpitWriteRepository(warehouseCockpitPool)
  : undefined;
// undefined when PREDICTOR_URL isn't set (local dev, most likely) - the
// predict route below checks for this and answers 503, same convention as
// reportingRepository/cockpitReadRepository above.
const predictorClient = config.predictorUrl
  ? createHttpPredictorClient(config.predictorUrl)
  : undefined;
registerEmailNotifications(ordersRepository);
registerTelegramNotifications(ordersRepository);

const app = new OpenAPIHono({
  defaultHook: (result, c) => {
    if (!result.success) {
      return c.json(
        { error: "invalid_input", message: result.error.issues[0]?.message ?? "Invalid request." },
        400,
      );
    }
  },
});

app.use(
  "*",
  cors({
    origin: (origin) =>
      origin && config.allowedOrigins.includes(origin) ? origin : config.allowedOrigins[0],
    // PATCH added for the admin panel's discount/status-update endpoints -
    // without it here, the CORS preflight succeeds but the browser then
    // silently refuses to send the actual PATCH request at all
    // (net::ERR_FAILED, no server-side log, since it never arrives).
    allowMethods: ["GET", "POST", "PATCH", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  }),
);

// Anything thrown inside a route handler and not caught locally lands here
// instead of Hono's default bare 500 - reported to Sentry (no-ops if
// SENTRY_DSN isn't set, see instrument.ts) so a real bug in, say, an order
// submission is something we find out about instead of only the customer.
app.onError((err, c) => {
  Sentry.captureException(err);
  console.error("Unhandled error:", err);
  return c.json(
    { error: "internal_error", message: "Something went wrong. Please try again." },
    500,
  );
});

// Health check stays unversioned and outside /v1 - it's for infra probes
// (Docker healthchecks, uptime monitors), not API consumers, and it should
// never break if the API's version ever changes.
app.get("/health", (c) => c.json({ ok: true }));

// Telegram webhook: send the bot any message from the owner's own chat, get
// back every upcoming order. Unversioned and outside /v1 like /health above -
// this is Telegram-to-us infra, not a customer/API-consumer surface, and
// deliberately never appears in the generated /v1/doc.
//
// Disabled (404) unless all three Telegram vars are set - same "optional
// integration degrades gracefully" rule the outbound alerts already follow.
// The secret-token header is checked BEFORE the body is ever parsed, both
// to reject non-Telegram traffic as cheaply as possible and so a malformed
// body from something that isn't real Telegram never reaches c.req.json().
//
// Always responds 200 once past the secret check - Telegram retries a
// webhook that doesn't get a fast 2xx, and retries here would mean
// duplicate replies (handleTelegramWebhookBody dedupes by update_id too,
// but there's no reason to invite retries in the first place). The actual
// work is intentionally NOT awaited: it's a DB query plus one-or-more
// outbound Telegram calls (which can be slowed further by rate-limit
// backoff - see telegram.ts), and responding fast avoids any risk of
// Telegram's own webhook timeout. The `.catch()` here is not optional -
// this is a long-lived Node process (not the Cloudflare-Workers-style
// isolate this app used to run on), so an unhandled rejection would crash
// the whole process, taking down real order-taking with it.
app.post("/telegram/webhook", async (c) => {
  if (!config.telegramBotToken || !config.telegramChatId || !config.telegramWebhookSecret) {
    return c.json({ ok: false }, 404);
  }

  const secretHeader = c.req.header("X-Telegram-Bot-Api-Secret-Token") ?? "";
  if (!secureCompare(secretHeader, config.telegramWebhookSecret)) {
    return c.json({ ok: false }, 401);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: true }); // malformed body - nothing Telegram would ever send us
  }

  handleTelegramWebhookBody(body, ordersRepository).catch((err) => {
    Sentry.captureException(err);
    console.error("Telegram webhook handling failed:", err);
  });

  return c.json({ ok: true });
});

const v1 = new OpenAPIHono<{ Variables: AuthVariables }>();

// The first real "you must be signed in" checks in this codebase - see
// authMiddleware.ts. Registered before the routes they guard, since Hono
// composes middleware and handlers for a path in registration order.
v1.use("/orders", requireAuth(sessionsRepository));
// Hono matches these paths EXACTLY - "/orders" above does not cover
// "/orders/:id". Without this second line the order-detail route below would
// be completely unauthenticated, letting anyone read any order by guessing an
// id. The admin app needs the same pair for the same reason.
v1.use("/orders/*", requireAuth(sessionsRepository));
v1.use("/me", requireAuth(sessionsRepository));
v1.use("/auth/logout", requireAuth(sessionsRepository));

// Lets the generated OpenAPI document at /v1/doc correctly describe which
// routes need a bearer token - the actual enforcement is requireAuth()
// above; this just keeps the documentation (and a future app's generated
// client) accurate.
v1.openAPIRegistry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
});

const menuRoute = createRoute({
  method: "get",
  path: "/menu",
  operationId: "getMenu",
  summary: "Get the current menu",
  security: [], // deliberately public - this whole API has no auth today
  responses: {
    200: {
      content: { "application/json": { schema: z.object({ items: z.array(MenuItemSchema) }) } },
      description: "The current menu.",
    },
  },
});
v1.openapi(menuRoute, (c) =>
  c.json({
    items: MENU.map(({ sku, name, priceCents, description }) => ({
      sku,
      name,
      priceCents,
      description,
    })),
  }),
);

const availabilityRoute = createRoute({
  method: "get",
  path: "/availability",
  operationId: "getAvailability",
  summary: "Get upcoming orderable delivery/pickup dates",
  security: [], // deliberately public - this whole API has no auth today
  responses: {
    200: {
      content: { "application/json": { schema: z.object({ dates: z.array(z.string()) }) } },
      description: "Upcoming orderable Saturdays (YYYY-MM-DD).",
    },
  },
});
v1.openapi(availabilityRoute, (c) => c.json({ dates: getAvailableDeliveryDates(new Date(), 4) }));

const deliveryQuoteRoute = createRoute({
  method: "post",
  path: "/delivery-quote",
  operationId: "quoteDeliveryFee",
  summary: "Preview the delivery fee for an address",
  security: [], // deliberately public - this whole API has no auth today
  request: {
    body: { content: { "application/json": { schema: DeliveryAddressSchema } }, required: true },
  },
  responses: {
    200: {
      content: { "application/json": { schema: DeliveryQuoteResponseSchema } },
      description: "Whether the address is deliverable and, if so, at what fee.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The request body failed validation.",
    },
  },
});
// Public, no mutation - lets the customer see the delivery fee before they
// submit an order. Deliberately re-run in full by POST /orders below, never
// trusted as-is: this endpoint is a preview, not an authorization.
v1.openapi(deliveryQuoteRoute, (c) => {
  const address = c.req.valid("json");
  const result = quoteDeliveryForAddress(address);
  if (!result.ok) {
    return c.json({ error: result.reason, message: result.message }, 400);
  }
  return c.json(result, 200);
});

const postalCodeCheckRoute = createRoute({
  method: "get",
  path: "/postal-code-check",
  operationId: "checkPostalCode",
  summary: "Live-check whether a postal code is deliverable, and at what fee",
  security: [], // deliberately public - this whole API has no auth today
  request: { query: PostalCodeCheckQuerySchema },
  responses: {
    200: {
      content: { "application/json": { schema: PostalCodeCheckResponseSchema } },
      description: "Whether the postal code is deliverable and, if so, at what fee.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The postal code isn't a valid 5-digit German PLZ.",
    },
  },
});
// Public, no mutation, postal-code-only - lets the order page show the
// delivery fee live as the customer types, with no button and without
// needing the rest of the address yet (see checkPostalCode's own doc
// comment for why this is a separate endpoint from /delivery-quote rather
// than a loosened version of it). Deliberately re-run in full by POST
// /orders at submission time, same as /delivery-quote - never trusted as
// authorization for the price used when the order is actually placed.
v1.openapi(postalCodeCheckRoute, (c) => {
  const { postalCode } = c.req.valid("query");
  const result = checkPostalCode(postalCode);
  if (!result.ok) {
    return c.json({ error: result.reason, message: result.message }, 400);
  }
  return c.json(result, 200);
});

// --- Customer accounts -----------------------------------------------------

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function clientIp(c: { req: { header: (name: string) => string | undefined } }): string | null {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

async function issueSession(customerId: string): Promise<string> {
  const now = new Date();
  const token = generateSessionToken();
  await sessionsRepository.createSession({
    id: newId("sess"),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60_000),
    customerId,
    tokenHash: hashToken(token),
  });
  return token;
}

const registerRoute = createRoute({
  method: "post",
  path: "/auth/register",
  operationId: "register",
  summary: "Start registration - sends a one-time verification code to the phone number",
  security: [], // deliberately public - this is how a new account begins
  request: {
    body: { content: { "application/json": { schema: RegisterInputSchema } }, required: true },
  },
  responses: {
    201: {
      content: { "application/json": { schema: RegisterResultSchema } },
      description: "Verification code sent.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Invalid input, or already registered.",
    },
    429: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Too many codes requested.",
    },
  },
});
v1.openapi(registerRoute, async (c) => {
  const body = c.req.valid("json");
  const phone = body.phone.trim();
  const email = body.email.trim().toLowerCase();

  // An unclaimed profile for this phone (a WhatsApp contact or staff phone
  // order) does NOT block registration - registering is how they claim it.
  if (await customersRepository.registrationBlocked(phone, email)) {
    return c.json(
      {
        error: "already_registered",
        message: "An account with this phone or email already exists. Please log in instead.",
      },
      400,
    );
  }

  const ipAddress = clientIp(c);
  const [byPhoneHour, byPhoneDay, byIp] = await Promise.all([
    otpRepository.countRecentSendsByPhone(phone, 1),
    otpRepository.countRecentSendsByPhone(phone, 24),
    ipAddress ? otpRepository.countRecentSendsByIp(ipAddress, 1) : Promise.resolve(0),
  ]);
  if (
    byPhoneHour >= OTP_MAX_SENDS_PER_PHONE_PER_HOUR ||
    byPhoneDay >= OTP_MAX_SENDS_PER_PHONE_PER_DAY ||
    byIp >= OTP_MAX_SENDS_PER_IP_PER_HOUR
  ) {
    return c.json(
      {
        error: "too_many_requests",
        message: "Too many verification codes requested. Please try again later.",
      },
      429,
    );
  }

  const passwordHash = await hashPassword(body.password);
  const code = generateOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES * 60_000);

  await otpRepository.createOtp({
    id: newId("otp"),
    createdAt: now.toISOString(),
    expiresAt,
    phone,
    ipAddress,
    codeHash: hashOtpCode(code),
    pending: {
      name: body.name.trim(),
      email,
      passwordHash,
      dateOfBirth: body.dateOfBirth,
      address: body.address,
    },
  });

  // Send the SAME code over both channels, every time - not one-then-
  // fallback. Either can silently fail to actually reach the customer (a
  // carrier drops an SMS, an inbox provider spam-filters the email) with no
  // way for this server to detect that in advance, so the reliable fix is
  // giving the customer two independent chances to find the code rather
  // than guessing which channel to trust. Run concurrently so a slow/down
  // provider on one side doesn't delay the other.
  const [smsSent, emailSent] = await Promise.all([
    sendOtpSms(phone, code),
    sendOtpEmail(email, body.name.trim(), code),
  ]);

  if (!smsSent) {
    // Fire-and-forget: a Telegram alert is how the owner finds out BerlinSMS
    // is down, instead of finding out from a customer complaint (see the
    // incident this was built for).
    sendTelegramMessage(`⚠️ OTP SMS failed for ${phone}. Check BerlinSMS.`).catch(() => {});
  }

  const channels: ("sms" | "email")[] = [
    ...(smsSent ? (["sms"] as const) : []),
    ...(emailSent ? (["email"] as const) : []),
  ];

  if (channels.length === 0) {
    return c.json(
      {
        error: "otp_send_failed",
        message:
          "Couldn't send the verification code by SMS or email right now. Please try again shortly.",
      },
      400,
    );
  }

  const bothSent = smsSent && emailSent;
  const message = bothSent
    ? `We've sent a verification code to your phone and to ${email}. ` +
      "If you don't see the email in a minute or two, please check your spam/junk folder."
    : smsSent
      ? `A verification code was texted to your phone. (We couldn't email it to ${email} - ` +
        "double-check that address is correct.)"
      : `We couldn't text your phone, so we've emailed the code to ${email} instead - ` +
        "check your spam/junk folder if you don't see it.";

  return c.json(
    {
      phone,
      expiresAt: expiresAt.toISOString(),
      message,
      channels,
    },
    201,
  );
});

const verifyOtpRoute = createRoute({
  method: "post",
  path: "/auth/verify-otp",
  operationId: "verifyOtp",
  summary: "Confirm the registration code and create the account",
  security: [], // deliberately public - can't require login to finish signing up
  request: {
    body: { content: { "application/json": { schema: VerifyOtpInputSchema } }, required: true },
  },
  responses: {
    201: {
      content: { "application/json": { schema: AuthResultSchema } },
      description: "Account created and logged in.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No pending/expired code, too many attempts, or incorrect code.",
    },
  },
});
v1.openapi(verifyOtpRoute, async (c) => {
  const { phone, code } = c.req.valid("json");

  const otp = await otpRepository.findLatestActiveByPhone(phone.trim());
  if (!otp) {
    return c.json(
      {
        error: "no_pending_code",
        message: "No pending verification code for this phone. Please register again.",
      },
      400,
    );
  }
  if (otp.expiresAt.getTime() < Date.now()) {
    return c.json(
      {
        error: "code_expired",
        message: "That code has expired. Please register again to get a new one.",
      },
      400,
    );
  }
  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    return c.json(
      {
        error: "too_many_attempts",
        message: "Too many incorrect attempts. Please register again to get a new code.",
      },
      400,
    );
  }

  if (!hashesMatch(hashOtpCode(code), otp.codeHash)) {
    await otpRepository.incrementAttempts(otp.id);
    return c.json({ error: "incorrect_code", message: "Incorrect code. Please try again." }, 400);
  }

  const now = new Date();
  const registrant: CustomerRecord = {
    id: newId("cust"),
    createdAt: now.toISOString(),
    phone: otp.phone,
    email: otp.pending.email,
    name: otp.pending.name,
    dateOfBirth: otp.pending.dateOfBirth,
    address: otp.pending.address,
    passwordHash: otp.pending.passwordHash,
  };

  // Phone ownership is now proven, so if staff or a WhatsApp import already
  // created an unclaimed row for this phone, the registration fills in that
  // row (same customer id - orders already recorded for them stay theirs)
  // instead of creating a duplicate. Otherwise a fresh row is inserted.
  let customer: CustomerRecord;
  try {
    ({ customer } = await customersRepository.registerOrClaim(registrant));
  } catch (err) {
    if (isUniqueViolation(err)) {
      return c.json(
        {
          error: "already_registered",
          message: "An account with this phone or email already exists. Please log in instead.",
        },
        400,
      );
    }
    throw err;
  }
  await otpRepository.consumeOtp(otp.id);

  const token = await issueSession(customer.id);
  return c.json({ token, customer: toPublicCustomer(customer) }, 201);
});

const loginRoute = createRoute({
  method: "post",
  path: "/auth/login",
  operationId: "login",
  summary: "Log in with phone or email + password",
  security: [], // deliberately public - this is how a session begins
  request: {
    body: { content: { "application/json": { schema: LoginInputSchema } }, required: true },
  },
  responses: {
    200: {
      content: { "application/json": { schema: AuthResultSchema } },
      description: "Logged in.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Incorrect credentials, or the account is temporarily locked.",
    },
  },
});
v1.openapi(loginRoute, async (c) => {
  const body = c.req.valid("json");
  // Email logins are case-insensitive; anything else is treated as a phone
  // number and normalised the same way registration stored it, so "0170 …"
  // finds the account registered as "+49170 …".
  const rawIdentifier = body.identifier.trim().toLowerCase();
  const identifier = rawIdentifier.includes("@") ? rawIdentifier : normalizePhone(rawIdentifier);
  const invalidCredentials = () =>
    c.json(
      { error: "invalid_credentials", message: "Incorrect phone/email or password." },
      401 as const,
    );

  // Same generic message whether the account doesn't exist or the password
  // was wrong - never let a login attempt reveal which phone numbers/emails
  // have an account.
  // An unclaimed profile (WhatsApp import / staff phone order) has no login
  // yet - treated exactly like "no such account", and deliberately without
  // counting a failed attempt, so nobody can lock out a login that doesn't
  // exist yet. The fix for that person is to register, which claims it.
  const customer = await customersRepository.findByPhoneOrEmail(identifier);
  if (!customer || !customer.claimed) {
    return invalidCredentials();
  }

  if (customer.lockedUntil && new Date(customer.lockedUntil).getTime() > Date.now()) {
    return c.json(
      {
        error: "account_locked",
        message: "Too many failed attempts. Please try again in a few minutes.",
      },
      401,
    );
  }

  if (!(await verifyPassword(body.password, customer.passwordHash))) {
    const newCount = customer.failedLoginCount + 1;
    const lockUntil =
      newCount >= LOGIN_MAX_FAILED_ATTEMPTS
        ? new Date(Date.now() + LOGIN_LOCKOUT_MINUTES * 60_000)
        : null;
    await customersRepository.recordFailedLogin(customer.id, lockUntil);
    return invalidCredentials();
  }

  await customersRepository.recordSuccessfulLogin(customer.id);
  const token = await issueSession(customer.id);
  return c.json({ token, customer: toPublicCustomer(customer) }, 200);
});

const logoutRoute = createRoute({
  method: "post",
  path: "/auth/logout",
  operationId: "logout",
  summary: "Log out (invalidates the current session)",
  security: [{ bearerAuth: [] }],
  responses: {
    204: { description: "Logged out." },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});
v1.openapi(logoutRoute, async (c) => {
  const token = c.req.header("Authorization")!.slice(7);
  await sessionsRepository.deleteByTokenHash(hashToken(token));
  return c.body(null, 204);
});

const meRoute = createRoute({
  method: "get",
  path: "/me",
  operationId: "getMe",
  summary: "Get the currently logged-in customer",
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: MeResultSchema } },
      description: "The logged-in customer.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});
v1.openapi(meRoute, async (c) => {
  const customer = await customersRepository.findById(c.get("customerId"));
  if (!customer) {
    return c.json({ error: "unauthorized", message: "Sign in required." }, 401);
  }
  return c.json({ customer: toPublicCustomer(customer) }, 200);
});

const passwordResetRequestRoute = createRoute({
  method: "post",
  path: "/auth/password-reset/request",
  operationId: "requestPasswordReset",
  summary: "Email a one-time password-reset link",
  security: [], // deliberately public - this is the entry point for someone who's locked out
  request: {
    body: {
      content: { "application/json": { schema: PasswordResetRequestInputSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: MessageResultSchema } },
      description: "Generic confirmation - see description.",
    },
  },
});
// Password reset is email-only, deliberately - never by phone/SMS. Always
// returns the same message regardless of whether the email matched an
// account, so this endpoint can never be used to check which email
// addresses have an account.
v1.openapi(passwordResetRequestRoute, async (c) => {
  const { email } = c.req.valid("json");
  const genericMessage = {
    message: "If an account exists with that email, we've sent a reset link.",
  } as const;

  // A placeholder address (unclaimed WhatsApp/staff profile) can't receive
  // mail and must never become a way into an account - registering is.
  const customer = await customersRepository.findByPhoneOrEmail(email.trim().toLowerCase());
  if (!customer || isPlaceholderEmail(customer.email)) {
    return c.json(genericMessage, 200);
  }

  const now = new Date();
  const token = generatePasswordResetToken();
  await passwordResetTokensRepository.createToken({
    id: newId("prt"),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MINUTES * 60_000),
    customerId: customer.id,
    tokenHash: hashToken(token),
  });

  const resetUrl = `${config.publicSiteUrl}/reset-password?token=${encodeURIComponent(token)}`;
  await sendPasswordResetEmail(customer.email, customer.name, resetUrl).catch((err) => {
    Sentry.captureException(err);
    console.error("sendPasswordResetEmail failed:", err);
  });

  return c.json(genericMessage, 200);
});

const passwordResetConfirmRoute = createRoute({
  method: "post",
  path: "/auth/password-reset/confirm",
  operationId: "confirmPasswordReset",
  summary: "Set a new password using an emailed reset link",
  security: [], // deliberately public - the token in the link IS the credential here
  request: {
    body: {
      content: { "application/json": { schema: PasswordResetConfirmInputSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: MessageResultSchema } },
      description: "Password updated.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Invalid or expired token.",
    },
  },
});
v1.openapi(passwordResetConfirmRoute, async (c) => {
  const { token, newPassword } = c.req.valid("json");

  const resetToken = await passwordResetTokensRepository.findValidByTokenHash(hashToken(token));
  if (!resetToken) {
    return c.json(
      {
        error: "invalid_token",
        message: "This reset link is invalid or has expired. Please request a new one.",
      },
      400,
    );
  }

  await customersRepository.updatePassword(resetToken.customerId, await hashPassword(newPassword));
  await passwordResetTokensRepository.markUsed(resetToken.id);
  // Kicks out anyone holding a previously-leaked session token - a real
  // security property of a password reset, not just hygiene.
  await sessionsRepository.deleteAllForCustomer(resetToken.customerId);

  return c.json({ message: "Password updated. Please log in with your new password." }, 200);
});

// --- Orders ------------------------------------------------------------

const ordersRoute = createRoute({
  method: "post",
  path: "/orders",
  operationId: "createOrder",
  summary: "Place a new order (cash on delivery)",
  security: [{ bearerAuth: [] }], // requires a logged-in account - no more guest checkout
  request: {
    body: { content: { "application/json": { schema: OrderInputSchema } }, required: true },
  },
  responses: {
    201: {
      content: { "application/json": { schema: OrderResultSchema } },
      description: "The order was created.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The request was invalid, or the address isn't deliverable.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});
v1.openapi(ordersRoute, async (c) => {
  const body = c.req.valid("json");
  const { items, deliveryDate, fulfillmentType, address, customerName, notes } = body;

  // customerEmail/customerPhone are never read from the request body - the
  // server always takes the locked, verified values from the logged-in
  // account, same "never trust the client" rule the delivery fee and menu
  // prices already follow (see orders.ts).
  const customer = await customersRepository.findById(c.get("customerId"));
  if (!customer) {
    return c.json({ error: "unauthorized", message: "Sign in required." }, 401);
  }

  if (!isDeliveryDateStillOrderable(deliveryDate, new Date())) {
    return c.json(
      {
        error: "invalid_delivery_date",
        message: "That delivery date is no longer available. Please pick a valid Saturday.",
      },
      400,
    );
  }

  // The server ALWAYS re-derives the delivery fee itself here — mirroring
  // how priceOrder() re-derives menu prices below. The client never sends a
  // fee, distance, or coordinates; a quote fetched from /delivery-quote a
  // moment earlier is only ever a preview, never a token of authorization.
  let addressFields: OrderRecord["address"] = null;
  let addressLat: number | null = null;
  let addressLng: number | null = null;
  let distanceKm: number | null = null;
  let deliveryFeeCents = 0;

  if (fulfillmentType === "delivery") {
    if (!address) {
      return c.json({ error: "address_required", message: "A delivery address is required." }, 400);
    }
    const quote = quoteDeliveryForAddress(address);
    if (!quote.ok) {
      return c.json({ error: quote.reason, message: quote.message }, 400);
    }
    if (!quote.deliverable) {
      const message =
        quote.reason === "address_not_found"
          ? "We couldn't find that address. Please check it and try again."
          : quote.reason === "outside_berlin"
            ? "That address is outside Berlin — delivery isn't available there. You're welcome to pick up for free instead."
            : "That address is too far for delivery. You're welcome to pick up for free instead.";
      return c.json({ error: quote.reason, message }, 400);
    }
    addressFields = address;
    addressLat = quote.lat;
    addressLng = quote.lng;
    distanceKm = quote.distanceKm;
    deliveryFeeCents = quote.feeCents;
  }

  let pricedItems: OrderRecord["items"];
  try {
    pricedItems = priceOrder(items);
  } catch (err) {
    if (err instanceof OrderValidationError) {
      return c.json({ error: "invalid_items", message: err.message }, 400);
    }
    throw err;
  }

  const order: OrderRecord = {
    id: `ord_${crypto.randomUUID()}`,
    createdAt: new Date().toISOString(),
    deliveryDate,
    fulfillmentType,
    address: addressFields,
    addressLat,
    addressLng,
    distanceKm,
    deliveryFeeCents,
    customerId: customer.id,
    customerName: customerName.trim(),
    customerEmail: customer.email,
    customerPhone: customer.phone,
    notes: notes?.trim() || null,
    subtotalCents: pricedItems.reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0),
    items: pricedItems,
    status: "received",
    discountCents: 0,
    discountReason: null,
    discountedAt: null,
    createdBy: "customer",
  };

  await ordersRepository.insertOrder(order);
  // Checkout edits (name always; address when this was a delivery order)
  // write through to the account, so the next checkout starts pre-filled
  // with whatever was last used.
  await customersRepository.updateProfile(customer.id, {
    name: order.customerName,
    address: addressFields ?? undefined,
  });
  // Fans out to every registered listener (currently email + Telegram) and
  // waits for all of them - see orderEvents.ts for why a plain EventEmitter
  // isn't used here.
  await emitOrderCreated(order);

  return c.json(
    {
      orderId: order.id,
      deliveryDate: order.deliveryDate,
      fulfillmentType: order.fulfillmentType,
      address: order.address,
      distanceKm: order.distanceKm,
      subtotalCents: order.subtotalCents,
      deliveryFeeCents: order.deliveryFeeCents,
      totalCents: totalCents(order),
      paymentMethod: "cash_on_delivery" as const,
    },
    201,
  );
});

/** An OrderRecord as its OWN customer sees it. Deliberately not toAdminOrder:
 * that shape carries the customer's name/email/phone and createdBy, none of
 * which this caller needs handed back to them. Always includes totalCents()
 * rather than making the client recompute it. */
function toCustomerOrder(order: OrderRecord) {
  return {
    id: order.id,
    createdAt: order.createdAt,
    deliveryDate: order.deliveryDate,
    fulfillmentType: order.fulfillmentType,
    address: order.address,
    distanceKm: order.distanceKm,
    subtotalCents: order.subtotalCents,
    deliveryFeeCents: order.deliveryFeeCents,
    discountCents: order.discountCents,
    discountReason: order.discountReason,
    totalCents: totalCents(order),
    status: order.status,
    notes: order.notes,
    items: order.items,
  };
}

const listMyOrdersRoute = createRoute({
  method: "get",
  path: "/orders",
  operationId: "listMyOrders",
  summary: "List the signed-in customer's own orders",
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: CustomerOrderListResponseSchema } },
      description: "The customer's orders, newest first.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});

v1.openapi(listMyOrdersRoute, async (c) => {
  const orders = await ordersRepository.listByCustomerId(c.get("customerId"));
  return c.json({ orders: orders.map(toCustomerOrder) }, 200);
});

const getMyOrderRoute = createRoute({
  method: "get",
  path: "/orders/{id}",
  operationId: "getMyOrder",
  summary: "Get one of the signed-in customer's own orders",
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: {
      content: { "application/json": { schema: CustomerOrderResultSchema } },
      description: "The order.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such order, or it belongs to someone else.",
    },
  },
});

v1.openapi(getMyOrderRoute, async (c) => {
  const { id } = c.req.valid("param");
  const order = await ordersRepository.findById(id);
  // findById does no ownership check of its own, so it happens here. A
  // mismatch returns 404, NOT 403: a 403 would confirm that an order with
  // this id exists, which is exactly what someone enumerating ids wants.
  if (!order || order.customerId !== c.get("customerId")) {
    return c.json({ error: "not_found", message: "Order not found." }, 404);
  }
  return c.json({ order: toCustomerOrder(order) }, 200);
});

// --- Admin panel ---------------------------------------------------------
// A completely separate OpenAPIHono instance (its own Variables shape,
// AdminAuthVariables, and its own "adminBearerAuth" security scheme) - an
// admin token and a customer token are never interchangeable, and this
// keeps that true structurally, not just by convention. See
// adminAuthMiddleware.ts / adminUsersRepository.ts / adminSessionsRepository.ts,
// and migrations-manual/0001_admin_and_order_extensions.sql for how
// admin_users/admin_sessions actually reach the live database (never via
// `npm run db:migrate` - see that file's own comment).

const v1Admin = new OpenAPIHono<{ Variables: AdminAuthVariables }>();

v1Admin.use("/orders", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/orders/*", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/customers", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/customers/*", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/me", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/logout", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/reporting", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/reporting/*", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/links", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/links/*", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/subscribers", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/cockpit", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/cockpit/*", requireAdminAuth(adminSessionsRepository));
v1Admin.use("/post-predict", requireAdminAuth(adminSessionsRepository));

v1Admin.openAPIRegistry.registerComponent("securitySchemes", "adminBearerAuth", {
  type: "http",
  scheme: "bearer",
});

async function issueAdminSession(adminUserId: string): Promise<string> {
  const now = new Date();
  const token = generateSessionToken();
  await adminSessionsRepository.createSession({
    id: newId("asess"),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ADMIN_SESSION_TTL_DAYS * 24 * 60 * 60_000),
    adminUserId,
    tokenHash: hashToken(token),
  });
  return token;
}

/** The one place an OrderRecord becomes the shape the admin API hands
 * back - always includes totalCents() rather than making every caller
 * recompute subtotal + delivery - discount by hand. */
function toAdminOrder(order: OrderRecord) {
  return {
    id: order.id,
    createdAt: order.createdAt,
    deliveryDate: order.deliveryDate,
    fulfillmentType: order.fulfillmentType,
    address: order.address,
    distanceKm: order.distanceKm,
    deliveryFeeCents: order.deliveryFeeCents,
    customerId: order.customerId,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    customerPhone: order.customerPhone,
    notes: order.notes,
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    discountReason: order.discountReason,
    totalCents: totalCents(order),
    status: order.status,
    createdBy: order.createdBy,
    items: order.items,
  };
}

const adminLoginRoute = createRoute({
  method: "post",
  path: "/login",
  operationId: "adminLogin",
  summary: "Admin login",
  security: [], // deliberately public - this is how an admin session begins
  request: {
    body: { content: { "application/json": { schema: AdminLoginInputSchema } }, required: true },
  },
  responses: {
    200: {
      content: { "application/json": { schema: AdminAuthResultSchema } },
      description: "Logged in.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Incorrect credentials.",
    },
  },
});
v1Admin.openapi(adminLoginRoute, async (c) => {
  const { email, password } = c.req.valid("json");
  const invalidCredentials = () =>
    c.json({ error: "invalid_credentials", message: "Incorrect email or password." }, 401 as const);

  const adminUser = await adminUsersRepository.findByEmail(email.trim().toLowerCase());
  if (!adminUser) return invalidCredentials();
  if (!(await verifyPassword(password, adminUser.passwordHash))) return invalidCredentials();

  const token = await issueAdminSession(adminUser.id);
  return c.json(
    { token, adminUser: { id: adminUser.id, email: adminUser.email, name: adminUser.name } },
    200,
  );
});

const adminLogoutRoute = createRoute({
  method: "post",
  path: "/logout",
  operationId: "adminLogout",
  summary: "Log out (invalidates the current admin session)",
  security: [{ adminBearerAuth: [] }],
  responses: {
    204: { description: "Logged out." },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});
v1Admin.openapi(adminLogoutRoute, async (c) => {
  const token = c.req.header("Authorization")!.slice(7);
  await adminSessionsRepository.deleteByTokenHash(hashToken(token));
  return c.body(null, 204);
});

const adminMeRoute = createRoute({
  method: "get",
  path: "/me",
  operationId: "adminMe",
  summary: "Get the currently logged-in admin user",
  security: [{ adminBearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: AdminMeResultSchema } },
      description: "The logged-in admin.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});
v1Admin.openapi(adminMeRoute, async (c) => {
  const adminUser = await adminUsersRepository.findById(c.get("adminUserId"));
  if (!adminUser) {
    return c.json({ error: "unauthorized", message: "Sign in required." }, 401);
  }
  return c.json(
    { adminUser: { id: adminUser.id, email: adminUser.email, name: adminUser.name } },
    200,
  );
});

const adminListOrdersRoute = createRoute({
  method: "get",
  path: "/orders",
  operationId: "adminListOrders",
  summary: "List/search orders",
  security: [{ adminBearerAuth: [] }],
  request: { query: AdminOrderListQuerySchema },
  responses: {
    200: {
      content: { "application/json": { schema: AdminOrderListResponseSchema } },
      description: "Matching orders, most recent first.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});
v1Admin.openapi(adminListOrdersRoute, async (c) => {
  const { deliveryDate, status, search } = c.req.valid("query");
  const orders = await ordersRepository.listAll({ deliveryDate, status, search });
  return c.json({ orders: orders.map(toAdminOrder) }, 200);
});

const adminGetOrderRoute = createRoute({
  method: "get",
  path: "/orders/{id}",
  operationId: "adminGetOrder",
  summary: "Get one order",
  security: [{ adminBearerAuth: [] }],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: {
      content: { "application/json": { schema: AdminOrderResultSchema } },
      description: "The order.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such order.",
    },
  },
});
v1Admin.openapi(adminGetOrderRoute, async (c) => {
  const { id } = c.req.valid("param");
  const order = await ordersRepository.findById(id);
  if (!order) return c.json({ error: "not_found", message: "Order not found." }, 404);
  return c.json({ order: toAdminOrder(order) }, 200);
});

const adminCustomerSearchRoute = createRoute({
  method: "get",
  path: "/customers/search",
  operationId: "adminCustomerSearch",
  summary: "Find an existing customer by exact phone or email",
  security: [{ adminBearerAuth: [] }],
  request: { query: AdminCustomerSearchQuerySchema },
  responses: {
    200: {
      content: { "application/json": { schema: AdminCustomerSearchResultSchema } },
      description: "The matching customer, or null if none.",
    },
  },
});
v1Admin.openapi(adminCustomerSearchRoute, async (c) => {
  const { identifier } = c.req.valid("query");
  const found = await customersRepository.findByPhoneOrEmail(identifier.trim().toLowerCase());
  return c.json({ customer: found ? toPublicCustomer(found) : null }, 200);
});

// --- Admin: Customers page ---------------------------------------------------
// Registered AFTER /customers/search on purpose, so "search" is never read as
// a customer id by /customers/{id}.

/** Every customer the admin list can show. Above this, the page needs real
 * server-side paging - at one Berlin kitchen's scale that is years away. */
const ADMIN_CUSTOMER_LIST_LIMIT = 5000;

function isPlaceholderAddress(address: CustomerRecord["address"]): boolean {
  return (
    address.street === PLACEHOLDER_ADDRESS.street &&
    address.postalCode === PLACEHOLDER_ADDRESS.postalCode
  );
}

/** The allowlist of what staff see in the list - placeholders become null,
 * and nothing login-related (hash, lockout) is ever included. */
function toAdminCustomer(
  customer: CustomerAdminRecord,
  orders: readonly OrderSummary[],
  today: string,
) {
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    email: isPlaceholderEmail(customer.email) ? null : customer.email,
    hasLogin: customer.claimedAt !== null,
    source: customer.source,
    customerSince: customer.createdAt,
    signedUpAt: customer.claimedAt,
    stats: customerStats(orders, today),
  };
}

const adminListCustomersRoute = createRoute({
  method: "get",
  path: "/customers",
  operationId: "adminListCustomers",
  summary: "Every customer with their order statistics",
  security: [{ adminBearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: AdminCustomerListResultSchema } },
      description: "All customers, newest first. Filtering/sorting happens in the page.",
    },
    401: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not signed in.",
    },
  },
});
v1Admin.openapi(adminListCustomersRoute, async (c) => {
  const [customers, summaries] = await Promise.all([
    customersRepository.listForAdmin(ADMIN_CUSTOMER_LIST_LIMIT),
    ordersRepository.listOrderSummaries(),
  ]);
  const byCustomer = new Map<string, OrderSummary[]>();
  for (const { customerId, ...summary } of summaries) {
    const list = byCustomer.get(customerId) ?? [];
    list.push(summary);
    byCustomer.set(customerId, list);
  }
  const today = todayIsoDate(new Date());
  return c.json(
    {
      customers: customers.map((cust) =>
        toAdminCustomer(cust, byCustomer.get(cust.id) ?? [], today),
      ),
      lapsedAfterDays: LAPSED_AFTER_DAYS,
    },
    200,
  );
});

async function loadAdminCustomerDetail(id: string) {
  const customer = await customersRepository.findAdminById(id);
  if (!customer) return null;
  const orders = await ordersRepository.listByCustomerId(id);
  const knownDob =
    customer.source !== "self_signup" && customer.dateOfBirth === PLACEHOLDER_DATE_OF_BIRTH
      ? null
      : customer.dateOfBirth;
  return {
    customer: {
      ...toAdminCustomer(customer, orders, todayIsoDate(new Date())),
      dateOfBirth: knownDob,
      address: isPlaceholderAddress(customer.address) ? null : customer.address,
      staffNotes: customer.staffNotes,
      favouriteItems: favouriteItems(orders),
    },
    orders: orders.map(toAdminOrder),
  };
}

const adminGetCustomerRoute = createRoute({
  method: "get",
  path: "/customers/{id}",
  operationId: "adminGetCustomer",
  summary: "One customer's profile, statistics and full order history",
  security: [{ adminBearerAuth: [] }],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: {
      content: { "application/json": { schema: AdminCustomerDetailResultSchema } },
      description: "The customer.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such customer.",
    },
  },
});
v1Admin.openapi(adminGetCustomerRoute, async (c) => {
  const detail = await loadAdminCustomerDetail(c.req.valid("param").id);
  if (!detail) return c.json({ error: "not_found", message: "Customer not found." }, 404);
  return c.json(detail, 200);
});

const adminUpdateCustomerNotesRoute = createRoute({
  method: "patch",
  path: "/customers/{id}/notes",
  operationId: "adminUpdateCustomerNotes",
  summary: "Replace the staff-only note on a customer",
  security: [{ adminBearerAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    body: {
      content: { "application/json": { schema: AdminCustomerNotesInputSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: AdminCustomerDetailResultSchema } },
      description: "The updated customer.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such customer.",
    },
  },
});
v1Admin.openapi(adminUpdateCustomerNotesRoute, async (c) => {
  const { id } = c.req.valid("param");
  const notes = c.req.valid("json").staffNotes?.trim() || null;
  if (!(await customersRepository.updateStaffNotes(id, notes))) {
    return c.json({ error: "not_found", message: "Customer not found." }, 404);
  }
  const detail = await loadAdminCustomerDetail(id);
  if (!detail) return c.json({ error: "not_found", message: "Customer not found." }, 404);
  return c.json(detail, 200);
});

// The platform totals in socialPlatformSummary already cover full history -
// this list is only "what's recent," so a small window is deliberate, not
// a missing paginate-everything feature.
const RECENT_SOCIAL_POSTS_LIMIT = 30;

const adminReportingRoute = createRoute({
  method: "get",
  path: "/reporting",
  operationId: "adminReporting",
  summary: "Marketing attribution + organic social reporting (reads the sibling warehouse)",
  security: [{ adminBearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: AdminReportingResultSchema } },
      description: "Aggregated social/channel/attribution data from the warehouse.",
    },
    503: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "WAREHOUSE_DATABASE_URL isn't configured on this deployment.",
    },
  },
});
v1Admin.openapi(adminReportingRoute, async (c) => {
  if (!reportingRepository) {
    return c.json(
      { error: "reporting_not_configured", message: "WAREHOUSE_DATABASE_URL is not set." },
      503,
    );
  }
  // All four independent reads, run concurrently - none depends on
  // another's result, and this is one admin page load, not a hot path
  // shared with anything customer-facing.
  const [
    socialPlatformSummary,
    recentSocialPosts,
    channelFunnel,
    channelRevenue,
    attributionCoverage,
  ] = await Promise.all([
    reportingRepository.getSocialPlatformSummary(),
    reportingRepository.getRecentSocialPosts(RECENT_SOCIAL_POSTS_LIMIT),
    reportingRepository.getChannelFunnel(),
    reportingRepository.getChannelRevenue(),
    reportingRepository.getAttributionCoverage(),
  ]);
  return c.json(
    {
      socialPlatformSummary,
      recentSocialPosts,
      channelFunnel,
      channelRevenue,
      attributionCoverage,
    },
    200,
  );
});

const adminAnalyticsRoute = createRoute({
  method: "get",
  path: "/reporting/analytics",
  operationId: "adminReportingAnalytics",
  summary:
    "Followers, website traffic, Search Console and YouTube analytics (reads the sibling warehouse)",
  security: [{ adminBearerAuth: [] }],
  request: { query: AdminAnalyticsQuerySchema },
  responses: {
    200: {
      content: { "application/json": { schema: AdminAnalyticsResultSchema } },
      description: "One section per source; a source that cannot be read reports `unavailable`.",
    },
    503: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "WAREHOUSE_DATABASE_URL isn't configured on this deployment.",
    },
  },
});
v1Admin.openapi(adminAnalyticsRoute, async (c) => {
  if (!analyticsRepository) {
    return c.json(
      { error: "reporting_not_configured", message: "WAREHOUSE_DATABASE_URL is not set." },
      503,
    );
  }
  const { days } = c.req.valid("query");
  const range = days === "7" ? 7 : days === "90" ? 90 : 28;
  return c.json(await analyticsRepository.getAnalytics(range), 200);
});

const adminListLinksRoute = createRoute({
  method: "get",
  path: "/links",
  operationId: "adminListLinks",
  summary: "Tagged links created in the Link builder, newest first",
  security: [{ adminBearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: TrackedLinkListSchema } },
      description: "The most recent links.",
    },
  },
});
v1Admin.openapi(adminListLinksRoute, async (c) => {
  return c.json({ links: await trackedLinksRepository.list(500) }, 200);
});

const adminCreateLinkRoute = createRoute({
  method: "post",
  path: "/links",
  operationId: "adminCreateLink",
  summary: "Create a tagged link (or return the identical one that already exists)",
  security: [{ adminBearerAuth: [] }],
  request: {
    body: { content: { "application/json": { schema: TrackedLinkInputSchema } }, required: true },
  },
  responses: {
    201: {
      content: { "application/json": { schema: TrackedLinkResultSchema } },
      description: "The link was created.",
    },
    200: {
      content: { "application/json": { schema: TrackedLinkResultSchema } },
      description: "An identical link already existed; it is returned unchanged.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "A tag is not allowed.",
    },
    409: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "This source and content are already used by a different link.",
    },
  },
});
v1Admin.openapi(adminCreateLinkRoute, async (c) => {
  const body = c.req.valid("json");
  const tags = {
    source: normalizeTag(body.source),
    medium: normalizeTag(body.medium),
    campaign: normalizeTag(body.campaign),
    content: normalizeTag(body.content),
  };
  const destinationPath = (body.destinationPath ?? "/").trim() || "/";

  const problems = validateTags(tags, destinationPath);
  if (problems.length > 0) {
    return c.json({ error: "invalid_tags", message: problems.join(" ") }, 400);
  }

  const url = buildTrackedUrl(config.publicSiteUrl, tags, destinationPath);
  const outcome = await trackedLinksRepository.insert({
    id: newId("lnk"),
    createdBy: c.get("adminUserId"),
    label: body.label,
    ...tags,
    destinationPath,
    url,
  });

  const stored = await trackedLinksRepository.findBySourceContent(tags.source, tags.content);
  if (!stored) {
    return c.json({ error: "link_not_found", message: "The link could not be read back." }, 400);
  }
  if (outcome === "created") return c.json({ link: stored, created: true }, 201);

  // Same source+content already exists. Identical details = the person tapped twice
  // or re-made a link they already had: hand it back. Different details = a real
  // clash, which must not silently reuse (or overwrite) the other link.
  const identical =
    stored.medium === tags.medium &&
    stored.campaign === tags.campaign &&
    stored.destinationPath === destinationPath;
  if (identical) return c.json({ link: stored, created: false }, 200);
  return c.json(
    {
      error: "link_exists",
      message: `"${tags.source}" + "${tags.content}" is already used by "${stored.label}" (campaign ${stored.campaign}, medium ${stored.medium}). Choose a different content name.`,
    },
    409,
  );
});

const adminSetLinkPostRoute = createRoute({
  method: "patch",
  path: "/links/{id}",
  operationId: "adminSetLinkPost",
  summary: "Attach (or clear) the published post a link belongs to",
  security: [{ adminBearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().min(1).max(80) }),
    body: {
      content: { "application/json": { schema: TrackedLinkPostInputSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: TrackedLinkResultSchema } },
      description: "The updated link.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Not a link to a post on a supported platform.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such link.",
    },
  },
});
v1Admin.openapi(adminSetLinkPostRoute, async (c) => {
  const { id } = c.req.valid("param");
  const { postUrl } = c.req.valid("json");

  let normalized: string | null = null;
  if (postUrl !== null && postUrl.trim() !== "") {
    normalized = normalizePostUrl(postUrl);
    if (!normalized) {
      return c.json(
        {
          error: "invalid_post_url",
          message:
            "That isn't a link to a post on Instagram, Facebook, Threads or YouTube. Paste the post's own link.",
        },
        400,
      );
    }
  }
  const updated = await trackedLinksRepository.setPostUrl(id, normalized);
  if (!updated) return c.json({ error: "not_found", message: "No link with that id." }, 404);
  return c.json({ link: updated, created: false }, 200);
});

const adminCockpitRoute = createRoute({
  method: "get",
  path: "/cockpit",
  operationId: "adminCockpit",
  summary: "CEO cockpit: yesterday's health + open problem alerts (ARCHITECTURE.md section 4)",
  security: [{ adminBearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: AdminCockpitResultSchema } },
      description: "Yesterday's health summary + every open cockpit_alert.",
    },
    503: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "WAREHOUSE_DATABASE_URL isn't configured on this deployment.",
    },
  },
});
v1Admin.openapi(adminCockpitRoute, async (c) => {
  if (!cockpitReadRepository) {
    return c.json(
      { error: "reporting_not_configured", message: "WAREHOUSE_DATABASE_URL is not set." },
      503,
    );
  }
  const [health, alerts] = await Promise.all([
    cockpitReadRepository.getYesterdayHealth(),
    cockpitReadRepository.getOpenAlerts(),
  ]);
  return c.json({ health, alerts }, 200);
});

const adminAcknowledgeAlertRoute = createRoute({
  method: "patch",
  path: "/cockpit/alerts/{id}/acknowledge",
  operationId: "adminAcknowledgeAlert",
  summary: "Acknowledge a cockpit alert (ARCHITECTURE.md section 4.2)",
  security: [{ adminBearerAuth: [] }],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    204: { description: "Acknowledged." },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such open, unacknowledged alert.",
    },
    503: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "WAREHOUSE_COCKPIT_DATABASE_URL isn't configured on this deployment.",
    },
  },
});
v1Admin.openapi(adminAcknowledgeAlertRoute, async (c) => {
  if (!cockpitWriteRepository) {
    return c.json(
      { error: "reporting_not_configured", message: "WAREHOUSE_COCKPIT_DATABASE_URL is not set." },
      503,
    );
  }
  const { id } = c.req.valid("param");
  const ok = await cockpitWriteRepository.acknowledgeAlert(id);
  if (!ok) {
    return c.json({ error: "not_found", message: "No such open, unacknowledged alert." }, 404);
  }
  return c.body(null, 204);
});

const adminResolveAlertRoute = createRoute({
  method: "patch",
  path: "/cockpit/alerts/{id}/resolve",
  operationId: "adminResolveAlert",
  summary: "Manually resolve a cockpit alert (ARCHITECTURE.md section 4.2)",
  security: [{ adminBearerAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    body: {
      required: false,
      content: { "application/json": { schema: AdminAlertResolveInputSchema } },
    },
  },
  responses: {
    204: { description: "Resolved." },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such open alert.",
    },
    503: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "WAREHOUSE_COCKPIT_DATABASE_URL isn't configured on this deployment.",
    },
  },
});
v1Admin.openapi(adminResolveAlertRoute, async (c) => {
  if (!cockpitWriteRepository) {
    return c.json(
      { error: "reporting_not_configured", message: "WAREHOUSE_COCKPIT_DATABASE_URL is not set." },
      503,
    );
  }
  const { id } = c.req.valid("param");
  const { resolution } = c.req.valid("json") ?? {};
  const ok = await cockpitWriteRepository.resolveAlert(id, resolution?.trim() || "manual");
  if (!ok) {
    return c.json({ error: "not_found", message: "No such open alert." }, 404);
  }
  return c.body(null, 204);
});

const adminPostPredictRoute = createRoute({
  method: "post",
  path: "/post-predict",
  operationId: "adminPostPredict",
  summary:
    "Predict whether a drafted, not-yet-published post will land above or below that " +
    "platform's typical engagement (sibling dhaka_kacchi_ai_harness repo's predictor/ " +
    "service - see ml/00-problem-framing through ml/05-production there for how the " +
    "model was built, compared against baselines, and chosen).",
  security: [{ adminBearerAuth: [] }],
  request: {
    body: { content: { "application/json": { schema: PredictPostInputSchema } } },
  },
  responses: {
    200: {
      content: { "application/json": { schema: PredictPostResultSchema } },
      description: "The prediction, its probability, and the top contributing factors.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The predictor service rejected the input (e.g. an unrecognized platform).",
    },
    502: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The predictor service is unreachable or returned an unexpected error.",
    },
    503: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "PREDICTOR_URL isn't configured on this deployment.",
    },
  },
});
v1Admin.openapi(adminPostPredictRoute, async (c) => {
  if (!predictorClient) {
    return c.json({ error: "predictor_not_configured", message: "PREDICTOR_URL is not set." }, 503);
  }
  const input = c.req.valid("json");
  try {
    const result = await predictorClient.predict({
      platform: input.platform,
      contentType: input.contentType,
      caption: input.caption,
      plannedPostedAt: input.plannedPostedAt,
    });
    return c.json(result, 200);
  } catch (err) {
    if (err instanceof PredictorServiceError) {
      if (err.status === 422) {
        return c.json({ error: "invalid_input", message: err.message }, 400);
      }
      Sentry.captureException(err);
      return c.json({ error: "predictor_unavailable", message: err.message }, 502);
    }
    throw err;
  }
});

const adminCreateOrderRoute = createRoute({
  method: "post",
  path: "/orders",
  operationId: "adminCreateOrder",
  summary: "Manually record an order placed by phone/WhatsApp",
  security: [{ adminBearerAuth: [] }],
  request: {
    body: { content: { "application/json": { schema: AdminOrderInputSchema } }, required: true },
  },
  responses: {
    201: {
      content: { "application/json": { schema: AdminOrderResultSchema } },
      description: "The order was created.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Invalid input.",
    },
    409: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "A customer with this phone or email already exists.",
    },
  },
});
v1Admin.openapi(adminCreateOrderRoute, async (c) => {
  const body = c.req.valid("json");
  const {
    items,
    deliveryDate,
    fulfillmentType,
    address,
    customerName,
    notes,
    existingCustomerId,
    newCustomer,
  } = body;

  if (!existingCustomerId && !newCustomer) {
    return c.json(
      { error: "customer_required", message: "Provide existingCustomerId or newCustomer." },
      400,
    );
  }
  if (existingCustomerId && newCustomer) {
    return c.json(
      { error: "invalid_input", message: "Provide only one of existingCustomerId or newCustomer." },
      400,
    );
  }

  // Deliberately isValidSaturday, not isDeliveryDateStillOrderable - staff
  // recording a late phone order is exactly the point of this endpoint, so
  // the Friday-18:00 cutoff is skipped, but the date must still be a real
  // Saturday.
  if (!isValidSaturday(deliveryDate)) {
    return c.json(
      { error: "invalid_delivery_date", message: "Delivery date must be a Saturday (YYYY-MM-DD)." },
      400,
    );
  }

  let customer: CustomerRecord;
  if (existingCustomerId) {
    const found = await customersRepository.findById(existingCustomerId);
    if (!found) {
      return c.json({ error: "customer_not_found", message: "No customer with that id." }, 400);
    }
    customer = found;
  } else {
    const input = newCustomer!;
    const phone = input.phone.trim();
    const newRecord: CustomerRecord = {
      id: newId("cust"),
      createdAt: new Date().toISOString(),
      phone,
      // Staff may not have an email/DOB/address on hand - placeholders fill
      // the NOT NULL columns (see customers.ts) until the customer registers
      // and claims this row with their own details.
      email: input.email?.trim().toLowerCase() || placeholderEmailForPhone(phone),
      name: input.name.trim(),
      dateOfBirth: input.dateOfBirth ?? PLACEHOLDER_DATE_OF_BIRTH,
      address: input.address ?? PLACEHOLDER_ADDRESS,
      // A cryptographically random, never-communicated password - not a
      // "readable password" generator, same primitive a session token
      // uses. The row stays unclaimed until the customer registers on the
      // site with this phone (or resets the password via a real email).
      passwordHash: await hashPassword(generateSessionToken()),
    };
    const inserted = await customersRepository.insertUnclaimedCustomer(newRecord, {
      source: "staff",
    });
    if (!inserted) {
      return c.json(
        {
          error: "already_registered",
          message: "A customer with this phone or email already exists — search instead.",
        },
        409,
      );
    }
    customer = newRecord;
  }

  // Same server-side re-derivation as the public POST /orders - never
  // trust the client for price/fee, admin or not.
  let addressFields: OrderRecord["address"] = null;
  let addressLat: number | null = null;
  let addressLng: number | null = null;
  let distanceKm: number | null = null;
  let deliveryFeeCents = 0;

  if (fulfillmentType === "delivery") {
    if (!address) {
      return c.json({ error: "address_required", message: "A delivery address is required." }, 400);
    }
    const quote = quoteDeliveryForAddress(address);
    if (!quote.ok) {
      return c.json({ error: quote.reason, message: quote.message }, 400);
    }
    if (!quote.deliverable) {
      const message =
        quote.reason === "address_not_found"
          ? "We couldn't find that address. Please check it and try again."
          : quote.reason === "outside_berlin"
            ? "That address is outside Berlin — delivery isn't available there."
            : "That address is too far for delivery.";
      return c.json({ error: quote.reason, message }, 400);
    }
    addressFields = address;
    addressLat = quote.lat;
    addressLng = quote.lng;
    distanceKm = quote.distanceKm;
    deliveryFeeCents = quote.feeCents;
  }

  let pricedItems: OrderRecord["items"];
  try {
    pricedItems = priceOrder(items);
  } catch (err) {
    if (err instanceof OrderValidationError) {
      return c.json({ error: "invalid_items", message: err.message }, 400);
    }
    throw err;
  }

  const order: OrderRecord = {
    id: newId("ord"),
    createdAt: new Date().toISOString(),
    deliveryDate,
    fulfillmentType,
    address: addressFields,
    addressLat,
    addressLng,
    distanceKm,
    deliveryFeeCents,
    customerId: customer.id,
    customerName: customerName.trim(),
    customerEmail: customer.email,
    customerPhone: customer.phone,
    notes: notes?.trim() || null,
    subtotalCents: pricedItems.reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0),
    items: pricedItems,
    status: "received",
    discountCents: 0,
    discountReason: null,
    discountedAt: null,
    createdBy: "staff",
  };

  await ordersRepository.insertOrder(order);
  await customersRepository.updateProfile(customer.id, {
    name: order.customerName,
    address: addressFields ?? undefined,
  });
  // Same event as the public flow - Telegram + email fire identically for
  // a staff-entered order, with zero new notification code needed here.
  await emitOrderCreated(order);

  return c.json({ order: toAdminOrder(order) }, 201);
});

const adminApplyDiscountRoute = createRoute({
  method: "patch",
  path: "/orders/{id}/discount",
  operationId: "adminApplyDiscount",
  summary: "Set (or clear) an order's discount",
  security: [{ adminBearerAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: AdminDiscountInputSchema } }, required: true },
  },
  responses: {
    200: {
      content: { "application/json": { schema: AdminOrderResultSchema } },
      description: "Discount applied.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Invalid discount.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such order.",
    },
  },
});
// Replaces (never accumulates) the order's current discount - calling this
// twice sets the discount to whatever the second call says, it doesn't
// stack. Re-fires the discount-applied notifications every successful
// call, by design (see email.ts/telegram.ts) - the admin UI must confirm
// before submitting, since a fumbled double-submit here double-notifies
// the customer/owner.
v1Admin.openapi(adminApplyDiscountRoute, async (c) => {
  const { id } = c.req.valid("param");
  const { discountCents, discountReason } = c.req.valid("json");

  const order = await ordersRepository.findById(id);
  if (!order) return c.json({ error: "not_found", message: "Order not found." }, 404);
  if (order.status === "cancelled") {
    return c.json({ error: "order_cancelled", message: "Can't discount a cancelled order." }, 400);
  }

  const maxDiscount = order.subtotalCents + order.deliveryFeeCents;
  if (discountCents > maxDiscount) {
    return c.json(
      {
        error: "discount_too_large",
        message: `Discount can't exceed the order total (€${(maxDiscount / 100).toFixed(2)}).`,
      },
      400,
    );
  }

  await ordersRepository.applyDiscount(id, {
    discountCents,
    discountReason: discountReason?.trim() || null,
  });
  const updated = (await ordersRepository.findById(id))!;

  await Promise.allSettled([
    sendDiscountAppliedEmail(updated).catch((err) => {
      Sentry.captureException(err);
      console.error("sendDiscountAppliedEmail failed:", err);
    }),
    sendDiscountAppliedTelegramMessage(updated).catch((err) => {
      Sentry.captureException(err);
      console.error("sendDiscountAppliedTelegramMessage failed:", err);
    }),
  ]);

  return c.json({ order: toAdminOrder(updated) }, 200);
});

const adminUpdateOrderRoute = createRoute({
  method: "patch",
  path: "/orders/{id}",
  operationId: "adminUpdateOrder",
  summary: "Correct an already-placed order's items or delivery details",
  security: [{ adminBearerAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    body: {
      content: { "application/json": { schema: AdminOrderUpdateInputSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: AdminOrderResultSchema } },
      description: "Order updated.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Invalid input, or the order can no longer be edited.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such order.",
    },
  },
});
// Re-fires the order-updated notifications every successful call, same
// "the admin UI must confirm before submitting" contract as
// adminApplyDiscountRoute - a fumbled double-submit here double-notifies the
// customer/owner.
v1Admin.openapi(adminUpdateOrderRoute, async (c) => {
  const { id } = c.req.valid("param");
  const { items, deliveryDate, fulfillmentType, address } = c.req.valid("json");

  const previous = await ordersRepository.findById(id);
  if (!previous) return c.json({ error: "not_found", message: "Order not found." }, 404);
  if (previous.status === "cancelled" || previous.status === "delivered") {
    return c.json(
      {
        error: "order_locked",
        message: `Can't edit a ${previous.status} order.`,
      },
      400,
    );
  }

  // Deliberately isValidSaturday, not isDeliveryDateStillOrderable - same
  // reasoning as adminCreateOrderRoute: staff correcting an order is exactly
  // the point of skipping the customer-facing Friday-18:00 cutoff.
  if (!isValidSaturday(deliveryDate)) {
    return c.json(
      { error: "invalid_delivery_date", message: "Delivery date must be a Saturday (YYYY-MM-DD)." },
      400,
    );
  }

  // Same server-side re-derivation as adminCreateOrderRoute - never trust
  // the client for price/fee, admin or not.
  let addressFields: OrderRecord["address"] = null;
  let addressLat: number | null = null;
  let addressLng: number | null = null;
  let distanceKm: number | null = null;
  let deliveryFeeCents = 0;

  if (fulfillmentType === "delivery") {
    if (!address) {
      return c.json({ error: "address_required", message: "A delivery address is required." }, 400);
    }
    const quote = quoteDeliveryForAddress(address);
    if (!quote.ok) {
      return c.json({ error: quote.reason, message: quote.message }, 400);
    }
    if (!quote.deliverable) {
      const message =
        quote.reason === "address_not_found"
          ? "We couldn't find that address. Please check it and try again."
          : quote.reason === "outside_berlin"
            ? "That address is outside Berlin — delivery isn't available there."
            : "That address is too far for delivery.";
      return c.json({ error: quote.reason, message }, 400);
    }
    addressFields = address;
    addressLat = quote.lat;
    addressLng = quote.lng;
    distanceKm = quote.distanceKm;
    deliveryFeeCents = quote.feeCents;
  }

  let pricedItems: OrderRecord["items"];
  try {
    pricedItems = priceOrder(items);
  } catch (err) {
    if (err instanceof OrderValidationError) {
      return c.json({ error: "invalid_items", message: err.message }, 400);
    }
    throw err;
  }

  await ordersRepository.updateOrder(id, {
    deliveryDate,
    fulfillmentType,
    address: addressFields,
    addressLat,
    addressLng,
    distanceKm,
    deliveryFeeCents,
    subtotalCents: pricedItems.reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0),
    items: pricedItems,
  });
  const updated = (await ordersRepository.findById(id))!;

  await Promise.allSettled([
    sendOrderUpdatedEmail(previous, updated).catch((err) => {
      Sentry.captureException(err);
      console.error("sendOrderUpdatedEmail failed:", err);
    }),
    sendOrderUpdatedTelegramMessage(previous, updated).catch((err) => {
      Sentry.captureException(err);
      console.error("sendOrderUpdatedTelegramMessage failed:", err);
    }),
  ]);

  return c.json({ order: toAdminOrder(updated) }, 200);
});

const adminUpdateStatusRoute = createRoute({
  method: "patch",
  path: "/orders/{id}/status",
  operationId: "adminUpdateStatus",
  summary: "Update an order's status",
  security: [{ adminBearerAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: AdminStatusInputSchema } }, required: true },
  },
  responses: {
    200: {
      content: { "application/json": { schema: AdminOrderResultSchema } },
      description: "Status updated.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Order already cancelled.",
    },
    404: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "No such order.",
    },
  },
});
v1Admin.openapi(adminUpdateStatusRoute, async (c) => {
  const { id } = c.req.valid("param");
  const { status } = c.req.valid("json");

  const order = await ordersRepository.findById(id);
  if (!order) return c.json({ error: "not_found", message: "Order not found." }, 404);
  if (order.status === "cancelled") {
    return c.json({ error: "order_cancelled", message: "This order is already cancelled." }, 400);
  }

  await ordersRepository.updateStatus(id, status);
  const updated = (await ordersRepository.findById(id))!;
  return c.json({ order: toAdminOrder(updated) }, 200);
});

// --- Marketing/behavioral events -------------------------------------------
// See migrations-manual/0002_events.sql for the full design rationale. This
// is a beacon endpoint: called from anonymous, logged-out browser sessions
// on every page view, so it's public (no auth) like the OTP-issuing routes
// above, and throttled the same way (count-by-IP, not the DB-layer failed-
// login-lockout machinery, which assumes an identifiable account).
const createEventRoute = createRoute({
  method: "post",
  path: "/events",
  operationId: "createEvent",
  summary: "Record a marketing/behavioral event (page_view, add_to_cart, purchase, ...)",
  security: [], // deliberately public - fired from anonymous, logged-out page loads
  request: {
    body: { content: { "application/json": { schema: EventInputSchema } }, required: true },
  },
  responses: {
    201: {
      content: { "application/json": { schema: EventResultSchema } },
      description: "Event recorded.",
    },
    429: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Too many events from this IP.",
    },
  },
});
v1.openapi(createEventRoute, async (c) => {
  const body = c.req.valid("json");
  const ipAddress = clientIp(c);

  if (
    ipAddress &&
    (await eventsRepository.countRecentByIp(ipAddress, 1)) >= EVENTS_MAX_PER_IP_PER_MINUTE
  ) {
    return c.json(
      { error: "too_many_requests", message: "Too many events. Please slow down." },
      429,
    );
  }

  const id = newId("evt");
  await eventsRepository.insertEvent({
    id,
    eventName: body.eventName,
    // Always server-assigned, never a client-supplied timestamp - see
    // migrations-manual/0002_events.sql.
    occurredAt: new Date(),
    source: "website",
    anonymousId: body.anonymousId ?? null,
    sessionId: body.sessionId ?? null,
    // A logged-in caller would authenticate via the existing bearer-token
    // flow; this endpoint stays fully public and unauthenticated, so
    // customer_id is always resolved server-side elsewhere (or left null),
    // never taken from the request body.
    customerId: null,
    orderId: body.orderId ?? null,
    ipAddress,
    properties: body.properties ?? {},
  });

  return c.json({ id }, 201);
});

const subscribeRoute = createRoute({
  method: "post",
  path: "/subscribe",
  operationId: "subscribe",
  summary: "Sign up for batch news (double opt-in: a confirmation email is sent)",
  security: [], // deliberately public - fired from the anonymous /subscribe page
  request: {
    body: { content: { "application/json": { schema: SubscribeInputSchema } }, required: true },
  },
  responses: {
    200: {
      content: { "application/json": { schema: OkResultSchema } },
      description:
        "Accepted. Always the same answer, whether or not the address was already on the list.",
    },
    429: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Too many sign-ups from this IP.",
    },
  },
});
v1.openapi(subscribeRoute, async (c) => {
  const { email, locale, source, website } = c.req.valid("json");
  const ok = c.json({ ok: true as const }, 200);

  // Honeypot filled in: pretend it worked, do nothing.
  if (website) return ok;

  const ipAddress = clientIp(c);
  if (ipAddress && !subscribeLimiter.allow(ipAddress)) {
    return c.json(
      { error: "too_many_requests", message: "Too many sign-ups. Please try again later." },
      429,
    );
  }

  const token = generatePasswordResetToken();
  const outcome = await subscribersRepository.upsertPending({
    id: newId("sub"),
    createdAt: new Date().toISOString(),
    email,
    locale,
    source,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + SUBSCRIBE_CONFIRM_TTL_DAYS * 24 * 60 * 60_000),
  });

  // Only a new or genuinely re-armed sign-up sends mail. An already-confirmed
  // address, or one asked for again within the throttle window, gets no email
  // and the SAME answer - so the endpoint can't reveal who is on the list, and
  // can't be used to flood one inbox.
  if (outcome.kind === "created" || outcome.kind === "refreshed") {
    const prefix = locale === "de" ? "/de" : "";
    const confirmUrl = `${config.publicSiteUrl}${prefix}/subscribe/?confirm=${encodeURIComponent(token)}`;
    await sendSubscriptionConfirmationEmail(email, confirmUrl, locale).catch((err) => {
      Sentry.captureException(err);
      console.error("sendSubscriptionConfirmationEmail failed:", err);
    });
  }
  return ok;
});

const subscribeConfirmRoute = createRoute({
  method: "post",
  path: "/subscribe/confirm",
  operationId: "confirmSubscription",
  summary: "Confirm a newsletter sign-up using the emailed link's token",
  security: [], // the token in the emailed link IS the credential
  request: {
    body: {
      content: { "application/json": { schema: SubscribeConfirmInputSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: OkResultSchema } },
      description: "Subscription confirmed.",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The link is invalid, already used, or expired.",
    },
  },
});
v1.openapi(subscribeConfirmRoute, async (c) => {
  const { token } = c.req.valid("json");
  const confirmed = await subscribersRepository.confirmByTokenHash(hashToken(token));
  if (!confirmed) {
    return c.json(
      {
        error: "invalid_token",
        message: "This confirmation link is invalid or has expired. Please sign up again.",
      },
      400,
    );
  }
  // The welcome email must never fail the confirmation itself.
  await sendSubscriptionWelcomeEmail(
    confirmed.email,
    confirmed.unsubscribeToken,
    confirmed.locale === "de" ? "de" : "en",
  ).catch((err) => {
    Sentry.captureException(err);
    console.error("sendSubscriptionWelcomeEmail failed:", err);
  });
  return c.json({ ok: true as const }, 200);
});

const unsubscribeRoute = createRoute({
  method: "post",
  path: "/subscribe/unsubscribe",
  operationId: "unsubscribe",
  summary: "Unsubscribe using the token from the link in a newsletter email",
  security: [], // the token in the emailed link IS the credential
  request: {
    body: { content: { "application/json": { schema: UnsubscribeInputSchema } }, required: true },
  },
  responses: {
    200: {
      content: { "application/json": { schema: OkResultSchema } },
      description: "Unsubscribed (repeating the call is harmless).",
    },
    400: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The link is not valid.",
    },
  },
});
v1.openapi(unsubscribeRoute, async (c) => {
  const { token } = c.req.valid("json");
  const found = await subscribersRepository.unsubscribeByToken(token);
  if (!found) {
    return c.json({ error: "invalid_token", message: "This unsubscribe link is not valid." }, 400);
  }
  return c.json({ ok: true as const }, 200);
});

// RFC 8058 one-click unsubscribe: Gmail and Apple Mail POST here directly from
// their own "Unsubscribe" button (the URL is in the List-Unsubscribe header),
// with a form body and the token in the query string - not the JSON the page
// above sends. Plain Hono route, so it isn't in the OpenAPI document.
v1.post("/subscribe/unsubscribe/one-click", async (c) => {
  const token = c.req.query("token") ?? "";
  if (token.length >= 20 && token.length <= 200) {
    await subscribersRepository.unsubscribeByToken(token);
  }
  return c.body(null, 200);
});

const adminSubscribersRoute = createRoute({
  method: "get",
  path: "/subscribers",
  operationId: "adminSubscribers",
  summary: "Newsletter subscribers: counts per status and the most recent sign-ups",
  security: [{ adminBearerAuth: [] }],
  responses: {
    200: {
      content: { "application/json": { schema: AdminSubscribersResultSchema } },
      description: "Counts and up to 5000 most recent subscribers.",
    },
  },
});
v1Admin.openapi(adminSubscribersRoute, async (c) => {
  return c.json(await subscribersRepository.list(5000), 200);
});

app.route("/v1", v1);
app.route("/v1/admin", v1Admin);

// The OpenAPI document a future app (or an AI coding agent building one)
// imports to generate a typed client - this IS the API reference; there is
// no separate hand-maintained document to drift from the code.
app.doc("/v1/doc", {
  openapi: "3.0.0",
  info: { title: "Dhaka Kacchi Ordering API", version: "1.0.0" },
  servers: [
    { url: "https://api.dhakakacchi.com/v1", description: "Production" },
    { url: "http://localhost:8787/v1", description: "Local development" },
  ],
});

/** Idempotent startup work. Creating the subscribers table here (rather than
 * needing a hand-run migration) means the feature works the moment this build
 * is deployed. Every statement is IF NOT EXISTS, so it cannot touch data, and
 * a failure is logged instead of stopping the API - ordering must keep working
 * even if the newsletter table can't be created. */
export async function runStartupMigrations(): Promise<void> {
  try {
    await subscribersRepository.ensureSchema();
  } catch (err) {
    Sentry.captureException(err);
    console.error("Could not ensure the subscribers table (newsletter sign-up will fail):", err);
  }
}

export default app;

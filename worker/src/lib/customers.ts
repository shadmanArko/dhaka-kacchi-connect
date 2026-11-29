/** Pure domain types for a customer account - no database, no HTTP. Kept
 * dependency-free on purpose, mirroring orders.ts: the persistence layer
 * (customersRepository.ts) depends on these types, not the other way around. */

export type AddressFields = {
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
};

/** Everything collected at registration, before the phone is verified. */
export type RegistrationInput = {
  phone: string; // E.164, e.g. "+491701234567"
  name: string;
  dateOfBirth: string; // YYYY-MM-DD
  address: AddressFields;
  email: string;
  password: string;
};

/** A real, verified account. */
export type CustomerRecord = {
  id: string;
  createdAt: string;
  phone: string;
  email: string;
  name: string;
  dateOfBirth: string;
  address: AddressFields;
  passwordHash: string;
};

/** A customer as staff see it in the admin panel: the account plus how it
 * came to exist and the staff-only note. Still carries passwordHash (it's a
 * CustomerRecord) - the admin API maps it through an explicit allowlist. */
export type CustomerAdminRecord = CustomerRecord & {
  source: CustomerSource;
  claimedAt: string | null; // ISO 8601; null = no login yet
  staffNotes: string | null;
};

/** The subset of a customer's own record ever handed back to the client -
 * never includes passwordHash. */
export type PublicCustomer = {
  id: string;
  phone: string;
  email: string;
  name: string;
  dateOfBirth: string;
  address: AddressFields;
};

// An explicit allowlist, not a subtractive spread ({ passwordHash: _, ...rest })
// - callers that pass a CustomerAuthRecord (findByPhoneOrEmail's return
// type, a CustomerRecord widened with failedLoginCount/lockedUntil) would
// otherwise leak those two fields into the response at runtime despite
// the PublicCustomer return type claiming otherwise, since a spread
// carries every property the real object has, not just the ones a type
// annotation names. Caught while building the admin customer-search
// endpoint, which calls this on the same findByPhoneOrEmail result
// POST /auth/login already did - that route had this exact leak too.
export function toPublicCustomer(customer: CustomerRecord): PublicCustomer {
  return {
    id: customer.id,
    phone: customer.phone,
    email: customer.email,
    name: customer.name,
    dateOfBirth: customer.dateOfBirth,
    address: customer.address,
  };
}

/** How a customer row first came to exist (`customers.source`) - never
 * changes afterwards, even once the person claims it with a login. */
export type CustomerSource = "self_signup" | "staff" | "whatsapp_import";

// Placeholders for an UNCLAIMED customer (staff-created on a phone/WhatsApp
// order, or imported from WhatsApp contacts) - someone we know only by phone
// and name. `customers` requires email/DOB/address NOT NULL (email is also
// UNIQUE), so a deterministic, per-phone placeholder keeps that index happy
// without colliding across different phone-only customers. ".internal" is
// reserved by RFC 8375 specifically so nothing ever tries to route real mail
// there. When the person registers, registerOrClaim overwrites all of these
// with what they typed.
const PLACEHOLDER_EMAIL_DOMAIN = "staff.dhakakacchi.internal";

export function placeholderEmailForPhone(phone: string): string {
  return `${phone.replace(/[^0-9]/g, "")}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

export function isPlaceholderEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`);
}

export const PLACEHOLDER_DATE_OF_BIRTH = "1970-01-01";

export const PLACEHOLDER_ADDRESS: AddressFields = {
  street: "N/A",
  houseNumber: "N/A",
  postalCode: "00000",
  city: "N/A",
};

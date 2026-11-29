import { useEffect, useState } from "react";
import { toast } from "sonner";
import { adminApi, ApiError, type AdminCustomerDetailResult, type AdminOrder } from "@/lib/api";
import { formatDate, formatEuro } from "@/lib/format";
import {
  localToday,
  relativeDay,
  SEGMENT_LABEL,
  SOURCE_LABEL,
  whatsAppChatLink,
} from "@/lib/adminCustomers";
import { STATUS_VARIANT } from "@/components/admin/orderStatus";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Berlin",
  });
}

function DateWithRelative({ date, today }: { date: string | null; today: string }) {
  if (!date) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      {formatDate(date, "short")}{" "}
      <span className="text-muted-foreground">({relativeDay(date, today)})</span>
    </>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border px-3 py-2">
      <div className="font-sans text-xs text-muted-foreground">{label}</div>
      <div className="font-sans text-sm font-medium">{children}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

function orderSummary(order: AdminOrder): string {
  return order.items.map((i) => `${i.quantity}× ${i.name}`).join(", ");
}

/**
 * Everything staff need about one customer, on one panel: how to reach them,
 * whether they have a login and where they came from, what they're worth and
 * how often they order, a private note, and every order they've placed.
 * Fetches its own data from the ?customer= id, so a pasted link works even
 * when the list behind it is filtered.
 */
export function CustomerDetailSheet({
  customerId,
  token,
  onClose,
  onOpenOrder,
}: {
  customerId: string | undefined;
  token: string;
  onClose: () => void;
  onOpenOrder: (orderId: string) => void;
}) {
  const [data, setData] = useState<AdminCustomerDetailResult | null>(null);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  useEffect(() => {
    setData(null);
    setError("");
    if (!customerId) return;
    let cancelled = false;
    adminApi
      .getCustomer(token, customerId)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setNotes(res.customer.staffNotes ?? "");
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof ApiError ? err.message : "Couldn't load this customer.");
      });
    return () => {
      cancelled = true;
    };
  }, [token, customerId]);

  async function saveNotes() {
    if (!data) return;
    setSavingNotes(true);
    try {
      const res = await adminApi.updateCustomerNotes(token, data.customer.id, notes.trim() || null);
      setData(res);
      setNotes(res.customer.staffNotes ?? "");
      toast.success("Notes saved.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't save the notes.");
    } finally {
      setSavingNotes(false);
    }
  }

  const today = localToday();
  const c = data?.customer;
  const notesChanged = c ? notes.trim() !== (c.staffNotes ?? "") : false;

  return (
    <Sheet open={!!customerId} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {!c && (
          <SheetHeader>
            <SheetTitle>Customer</SheetTitle>
            <SheetDescription>
              {error ? <span className="text-destructive">{error}</span> : "Loading…"}
            </SheetDescription>
          </SheetHeader>
        )}

        {c && data && (
          <>
            <SheetHeader>
              <SheetTitle>{c.name}</SheetTitle>
              <SheetDescription asChild>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={c.hasLogin ? "default" : "outline"}>
                    {c.hasLogin ? "Has an account" : "No account yet"}
                  </Badge>
                  <Badge variant={c.stats.segment === "lapsed" ? "destructive" : "secondary"}>
                    {SEGMENT_LABEL[c.stats.segment]}
                  </Badge>
                </div>
              </SheetDescription>
            </SheetHeader>

            <div className="mt-6 space-y-6 font-sans text-sm">
              <Section title="Contact">
                <p>
                  <span className="text-muted-foreground">Phone:</span>{" "}
                  <a href={`tel:${c.phone}`} className="underline-offset-2 hover:underline">
                    {c.phone}
                  </a>{" "}
                  ·{" "}
                  <a
                    href={whatsAppChatLink(c.phone)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-gold underline-offset-2 hover:underline"
                  >
                    Open WhatsApp chat
                  </a>
                </p>
                <p>
                  <span className="text-muted-foreground">Email:</span>{" "}
                  {c.email ? (
                    <a href={`mailto:${c.email}`} className="underline-offset-2 hover:underline">
                      {c.email}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">not known</span>
                  )}
                </p>
                <p>
                  <span className="text-muted-foreground">Address:</span>{" "}
                  {c.address ? (
                    `${c.address.street} ${c.address.houseNumber}, ${c.address.postalCode} ${c.address.city}`
                  ) : (
                    <span className="text-muted-foreground">not known</span>
                  )}
                </p>
                <p>
                  <span className="text-muted-foreground">Birthday:</span>{" "}
                  {c.dateOfBirth ? (
                    formatDate(c.dateOfBirth, "short")
                  ) : (
                    <span className="text-muted-foreground">not known</span>
                  )}
                </p>
              </Section>

              <Section title="Account">
                <p>{SOURCE_LABEL[c.source]}</p>
                <p className="text-muted-foreground">
                  Customer since {formatTimestamp(c.customerSince)}
                  {c.signedUpAt
                    ? ` · website account since ${formatTimestamp(c.signedUpAt)}`
                    : " · hasn't created a website account yet. When they sign up with this phone number, it becomes this same customer."}
                </p>
              </Section>

              <Section title="Orders at a glance">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Stat label="Orders">
                    {c.stats.orderCount}
                    {c.stats.cancelledCount > 0 && (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        (+{c.stats.cancelledCount} cancelled)
                      </span>
                    )}
                  </Stat>
                  <Stat label="Total spent">{formatEuro(c.stats.lifetimeValueCents)}</Stat>
                  <Stat label="Average order">
                    {c.stats.averageOrderCents === null
                      ? "—"
                      : formatEuro(c.stats.averageOrderCents)}
                  </Stat>
                  <Stat label="First order">
                    <DateWithRelative date={c.stats.firstOrderDate} today={today} />
                  </Stat>
                  <Stat label="Last order">
                    <DateWithRelative date={c.stats.lastOrderDate} today={today} />
                  </Stat>
                  <Stat label="Next order">
                    <DateWithRelative date={c.stats.nextOrderDate} today={today} />
                  </Stat>
                </div>
                {c.favouriteItems.length > 0 && (
                  <p>
                    <span className="text-muted-foreground">Usually orders:</span>{" "}
                    {c.favouriteItems.map((i) => `${i.name} (${i.quantity})`).join(", ")}
                  </p>
                )}
              </Section>

              <Section title="Staff notes (never shown to the customer)">
                <Label htmlFor="customer-notes" className="sr-only">
                  Staff notes
                </Label>
                <Textarea
                  id="customer-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={4}
                  maxLength={4000}
                  placeholder="Allergies, preferred pickup point, how they found us…"
                />
                <div className="flex justify-end">
                  <Button size="sm" onClick={saveNotes} disabled={!notesChanged || savingNotes}>
                    {savingNotes ? "Saving…" : "Save notes"}
                  </Button>
                </div>
              </Section>

              <Section title={`Order history (${data.orders.length})`}>
                {data.orders.length === 0 ? (
                  <p className="text-muted-foreground">
                    No orders in the system yet. Orders placed on WhatsApp before the website
                    existed aren't recorded here.
                  </p>
                ) : (
                  <ul className="divide-y divide-border rounded-md border border-border">
                    {data.orders.map((order) => (
                      <li key={order.id}>
                        <button
                          type="button"
                          onClick={() => onOpenOrder(order.id)}
                          className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
                        >
                          <span className="min-w-0">
                            <span className="block font-medium">
                              {formatDate(order.deliveryDate, "short")} ·{" "}
                              <span className="capitalize">{order.fulfillmentType}</span>
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {orderSummary(order)}
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1">
                            <span className="font-medium">{formatEuro(order.totalCents)}</span>
                            <Badge variant={STATUS_VARIANT[order.status]} className="capitalize">
                              {order.status}
                            </Badge>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

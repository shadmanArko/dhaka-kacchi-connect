import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { formatEuro, formatDate } from "@/lib/format";
import { toast } from "sonner";
import { adminApi, ApiError, type AdminOrder, type OrderStatus } from "@/lib/api";
import { useOrderItemsDeliveryForm } from "@/hooks/useOrderItemsDeliveryForm";
import { OrderItemQuantityList } from "@/components/admin/OrderItemQuantityList";
import { DeliveryDetailsFields } from "@/components/admin/DeliveryDetailsFields";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const DISCOUNT_PRESETS_CENTS = [200, 500, 1000];
const STATUS_OPTIONS: OrderStatus[] = ["received", "confirmed", "delivered", "cancelled"];

/**
 * The items + delivery-details editor for an already-placed order. A
 * separate component (not inline in OrderDetailSheet) so it can own its own
 * useOrderItemsDeliveryForm instance, mounted fresh - via `key={order.id}`
 * at the call site - every time editing starts or a different order opens,
 * rather than trying to re-seed one long-lived hook instance by hand.
 */
function OrderEditPanel({
  order,
  token,
  onSaved,
  onCancel,
}: {
  order: AdminOrder;
  token: string;
  onSaved: (order: AdminOrder) => void;
  onCancel: () => void;
}) {
  const form = useOrderItemsDeliveryForm({
    quantities: Object.fromEntries(order.items.map((item) => [item.sku, item.quantity])),
    deliveryDate: order.deliveryDate,
    fulfillmentType: order.fulfillmentType,
    street: order.address?.street ?? "",
    houseNumber: order.address?.houseNumber ?? "",
    postalCode: order.address?.postalCode ?? "",
    city: order.address?.city ?? "Berlin",
    knownDeliveryFeeCents: order.deliveryFeeCents,
    knownDistanceKm: order.distanceKm,
  });
  const [saving, setSaving] = useState(false);

  const canSave =
    form.menuState === "ready" && form.itemCount > 0 && form.dateValid && form.fulfillmentReady;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    try {
      const result = await adminApi.updateOrder(token, order.id, {
        items: form.itemsPayload(),
        deliveryDate: form.deliveryDate,
        fulfillmentType: form.fulfillmentType,
        address: form.addressPayload(),
      });
      toast.success(`Order updated — new total ${formatEuro(result.order.totalCents)}`);
      onSaved(result.order);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't save the order.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <OrderItemQuantityList
        menu={form.menu}
        menuState={form.menuState}
        quantities={form.quantities}
        onQtyChange={form.setQty}
        onRetry={form.retryMenu}
      />

      <DeliveryDetailsFields
        idPrefix={`edit-${order.id}`}
        deliveryDate={form.deliveryDate}
        onDeliveryDateChange={form.setDeliveryDate}
        dateValid={form.dateValid}
        fulfillmentType={form.fulfillmentType}
        onFulfillmentTypeChange={form.setFulfillmentType}
        street={form.street}
        onStreetChange={form.setStreet}
        houseNumber={form.houseNumber}
        onHouseNumberChange={form.setHouseNumber}
        postalCode={form.postalCode}
        onPostalCodeChange={form.setPostalCode}
        city={form.city}
        onCityChange={form.setCity}
        quoteState={form.quoteState}
        quote={form.quote}
        quoteError={form.quoteError}
      />

      <div className="flex items-center justify-between border-t border-border pt-3 font-sans text-sm">
        <span className="text-muted-foreground">
          {form.itemCount} {form.itemCount === 1 ? "item" : "items"}
        </span>
        <strong className="text-base">{formatEuro(form.totalCents)}</strong>
      </div>

      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </Button>
        <Button type="button" className="flex-1" onClick={save} disabled={!canSave || saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

export function OrderDetailSheet({
  order,
  token,
  onClose,
  onUpdated,
}: {
  order: AdminOrder | null;
  token: string;
  onClose: () => void;
  onUpdated: (order: AdminOrder) => void;
}) {
  const [discountEuros, setDiscountEuros] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [savingDiscount, setSavingDiscount] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [editingItems, setEditingItems] = useState(false);

  // Resets the discount form (and exits item-editing) to match the order's
  // current (server-confirmed) state every time a different order opens -
  // never carries a stale draft from the previously-open order into this one.
  useEffect(() => {
    if (order) {
      setDiscountEuros(order.discountCents > 0 ? (order.discountCents / 100).toFixed(2) : "");
      setDiscountReason(order.discountReason ?? "");
      setEditingItems(false);
    }
  }, [order?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!order) return null;

  const maxDiscountCents = order.subtotalCents + order.deliveryFeeCents;
  const parsedDiscountCents = Math.round((Number(discountEuros) || 0) * 100);
  const previewTotalCents = Math.max(
    0,
    order.subtotalCents + order.deliveryFeeCents - parsedDiscountCents,
  );
  // Number("abc") is NaN and (NaN || 0) * 100 is 0, so without the isFinite
  // check typing garbage into the field reads as "clear the discount" and
  // would silently wipe a real one.
  const discountInvalid =
    !Number.isFinite(Number(discountEuros)) ||
    parsedDiscountCents < 0 ||
    parsedDiscountCents > maxDiscountCents;
  const isCancelled = order.status === "cancelled";
  const isDelivered = order.status === "delivered";
  // Once an order is delivered or cancelled it's locked - same rule the
  // backend's adminUpdateOrderRoute enforces (400 order_locked), mirrored
  // here so staff see a disabled control instead of a save that always fails.
  const itemsLocked = isCancelled || isDelivered;

  // Saving an unchanged discount re-fires a real customer email AND a Telegram
  // message (the backend awaits both), so a fumbled second click spams the
  // customer. Compared against the `order` prop rather than a snapshot: the
  // parent replaces it via onUpdated after every save, while the sync effect
  // above keys on [order?.id] and deliberately does not re-run for the same
  // order. The backend stores discountReason as `trim() || null`, so an empty
  // draft ("") and a stored null must normalise to the same thing or this
  // would read permanently dirty.
  const savedReason = order.discountReason ?? "";
  const discountDirty =
    parsedDiscountCents !== order.discountCents || discountReason.trim() !== savedReason.trim();

  async function saveDiscount() {
    if (discountInvalid) return;
    setSavingDiscount(true);
    try {
      const result = await adminApi.applyDiscount(token, order!.id, {
        discountCents: parsedDiscountCents,
        discountReason: discountReason.trim() || undefined,
      });
      onUpdated(result.order);
      toast.success(
        parsedDiscountCents > 0
          ? `Discount saved — new total ${formatEuro(result.order.totalCents)}`
          : "Discount cleared",
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't save the discount.");
    } finally {
      setSavingDiscount(false);
    }
  }

  async function changeStatus(status: OrderStatus) {
    setSavingStatus(true);
    try {
      const result = await adminApi.updateStatus(token, order!.id, status);
      onUpdated(result.order);
      toast.success(`Status set to ${status}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't update the status.");
    } finally {
      setSavingStatus(false);
    }
  }

  function onStatusSelect(next: string) {
    const status = next as OrderStatus;
    // Cancelling excludes the order from the Telegram "upcoming orders"
    // reply and can't be trivially undone the same way a routine
    // received→confirmed→delivered bump can - the only status change that
    // gets a confirmation step, per the "don't nag routine progress, do
    // confirm anything close to destructive" rule.
    if (status === "cancelled") {
      setConfirmCancelOpen(true);
      return;
    }
    changeStatus(status);
  }

  return (
    <>
      <Sheet open onOpenChange={(next) => !next && onClose()}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{order.customerName}</SheetTitle>
            <SheetDescription>
              Order {order.id} · placed{" "}
              {new Date(order.createdAt).toLocaleString("en-GB", { timeZone: "Europe/Berlin" })}
            </SheetDescription>
          </SheetHeader>

          <div className="mt-6 space-y-6">
            <section className="space-y-1 font-sans text-sm">
              <p>
                <span className="text-muted-foreground">Phone:</span> {order.customerPhone}
                {" · "}
                <Link
                  to="/admin/customers"
                  search={{ customer: order.customerId }}
                  className="text-gold underline-offset-2 hover:underline"
                >
                  Customer profile
                </Link>
              </p>
              <p>
                <span className="text-muted-foreground">Email:</span> {order.customerEmail}
              </p>
              <p>
                <span className="text-muted-foreground">Saturday:</span>{" "}
                {formatDate(order.deliveryDate)}
              </p>
              <p className="capitalize">
                <span className="text-muted-foreground">Fulfillment:</span> {order.fulfillmentType}
                {order.fulfillmentType === "delivery" && order.address && (
                  <>
                    {" "}
                    — {order.address.street} {order.address.houseNumber}, {order.address.postalCode}{" "}
                    {order.address.city}
                    {order.distanceKm != null && ` (${order.distanceKm.toFixed(1)}km)`}
                  </>
                )}
              </p>
              {order.notes && (
                <p>
                  <span className="text-muted-foreground">Notes:</span> {order.notes}
                </p>
              )}
            </section>

            <section className="space-y-1 border-t border-border pt-4 font-sans text-sm">
              {editingItems ? (
                <OrderEditPanel
                  key={order.id}
                  order={order}
                  token={token}
                  onSaved={(updated) => {
                    onUpdated(updated);
                    setEditingItems(false);
                  }}
                  onCancel={() => setEditingItems(false)}
                />
              ) : (
                <>
                  {order.items.map((item) => (
                    <p key={item.sku}>
                      {item.quantity}x {item.name} ({formatEuro(item.unitPriceCents)} each)
                    </p>
                  ))}
                  <p className="pt-2 text-muted-foreground">
                    Subtotal: {formatEuro(order.subtotalCents)}
                    {order.deliveryFeeCents > 0 &&
                      ` · Delivery: ${formatEuro(order.deliveryFeeCents)}`}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    disabled={itemsLocked}
                    onClick={() => setEditingItems(true)}
                  >
                    Edit order
                  </Button>
                  {itemsLocked && (
                    <p className="text-xs text-muted-foreground">
                      Can't edit a {order.status} order.
                    </p>
                  )}
                </>
              )}
            </section>

            <section className="space-y-3 border-t border-border pt-4">
              <Label htmlFor="discount-amount">
                Discount{" "}
                {order.discountCents > 0 && `(currently ${formatEuro(order.discountCents)})`}
              </Label>
              <div className="flex gap-2">
                <Input
                  id="discount-amount"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder="0.00"
                  value={discountEuros}
                  onChange={(e) => setDiscountEuros(e.target.value)}
                  disabled={isCancelled}
                  className="w-28"
                />
                <div className="flex gap-1">
                  {DISCOUNT_PRESETS_CENTS.map((cents) => (
                    <Button
                      key={cents}
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isCancelled}
                      onClick={() => setDiscountEuros((cents / 100).toFixed(2))}
                    >
                      €{cents / 100}
                    </Button>
                  ))}
                </div>
              </div>
              <Input
                placeholder="Reason (optional, shown to the customer)"
                value={discountReason}
                onChange={(e) => setDiscountReason(e.target.value)}
                disabled={isCancelled}
              />
              <p className="font-sans text-sm">
                New total:{" "}
                <span className={discountInvalid ? "text-destructive" : "font-medium"}>
                  {discountInvalid
                    ? `Can't exceed ${formatEuro(maxDiscountCents)}`
                    : formatEuro(previewTotalCents)}
                </span>
              </p>
              <Button
                onClick={saveDiscount}
                disabled={isCancelled || discountInvalid || savingDiscount || !discountDirty}
                className="w-full"
              >
                {savingDiscount ? "Saving…" : "Save discount"}
              </Button>
            </section>

            <section className="space-y-2 border-t border-border pt-4">
              <Label htmlFor="order-status">Status</Label>
              <Select value={order.status} onValueChange={onStatusSelect} disabled={savingStatus}>
                <SelectTrigger id="order-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((status) => (
                    <SelectItem key={status} value={status} className="capitalize">
                      {status}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </section>
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmCancelOpen} onOpenChange={setConfirmCancelOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this order?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes it from the Telegram "upcoming orders" reply. This can't be undone from
              here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Never mind</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmCancelOpen(false);
                changeStatus("cancelled");
              }}
            >
              Cancel order
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

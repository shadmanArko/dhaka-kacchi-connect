import { useEffect, useMemo, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { adminApi, ApiError, type AdminCustomer } from "@/lib/api";
import { useAdminSession } from "@/hooks/useAdminSession";
import { formatDate, formatEuro } from "@/lib/format";
import {
  arrangeCustomers,
  countByView,
  latestActivity,
  localToday,
  relativeDay,
  SEGMENT_LABEL,
  SORT_LABEL,
  type CustomerSort,
  type CustomerView,
} from "@/lib/adminCustomers";
import { CustomerDetailSheet } from "@/components/admin/CustomerDetailSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// The open customer lives in ?customer= (same reason the Orders page uses
// ?order=): the site is a static export with no SPA fallback, so a dynamic
// /admin/customers/$id route couldn't be deep-linked or refreshed.
export const Route = createFileRoute("/admin/_layout/customers")({
  validateSearch: (search: Record<string, unknown>) => ({
    customer: typeof search.customer === "string" ? search.customer : undefined,
  }),
  head: () => ({ meta: [{ title: "Customers — Dhaka Kacchi Admin" }] }),
  component: AdminCustomersPage,
});

type LoadState = "loading" | "ready" | "error";

const VIEWS: { key: CustomerView; label: string; hint: string }[] = [
  { key: "all", label: "All customers", hint: "" },
  { key: "has_login", label: "Have an account", hint: "Signed up on the website" },
  { key: "no_login", label: "No account yet", hint: "Known from WhatsApp or a staff order" },
  { key: "repeat", label: "Repeat", hint: "2+ orders, ordered recently" },
  { key: "lapsed", label: "Lapsed", hint: "" }, // hint filled in from the API
  { key: "no_orders", label: "No orders on record", hint: "Worth a first-order nudge" },
];

function AdminCustomersPage() {
  const { token } = useAdminSession();
  const { customer: openCustomerId } = Route.useSearch();
  const navigate = useNavigate();

  const [customers, setCustomers] = useState<AdminCustomer[]>([]);
  const [lapsedAfterDays, setLapsedAfterDays] = useState(60);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const [view, setView] = useState<CustomerView>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<CustomerSort>("recent_order");

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    adminApi
      .listCustomers(token)
      .then((res) => {
        if (cancelled) return;
        setCustomers(res.customers);
        setLapsedAfterDays(res.lapsedAfterDays);
        setLoadState("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiError ? err.message : "Couldn't load customers.");
        setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  const rows = useMemo(
    () => arrangeCustomers(customers, { view, query, sort }),
    [customers, view, query, sort],
  );
  const counts = useMemo(() => countByView(customers), [customers]);
  const today = localToday();

  function openCustomer(id: string) {
    navigate({ to: "/admin/customers", search: { customer: id } });
  }

  if (loadState === "loading") {
    return (
      <p className="py-12 text-center font-sans text-sm text-muted-foreground">
        Loading customers…
      </p>
    );
  }
  if (loadState === "error") {
    return (
      <div className="py-12 text-center">
        <p className="mb-4 font-sans text-sm text-muted-foreground">{loadError}</p>
        <Button
          variant="outline"
          onClick={() => {
            setLoadState("loading");
            setReloadKey((n) => n + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-sans text-xl font-medium">Customers</h1>
        <p className="font-sans text-sm text-muted-foreground">
          One row per phone number, whether or not they&rsquo;ve signed up on the website. Click a
          customer for their full profile and order history.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            aria-pressed={view === v.key}
            title={v.key === "lapsed" ? `No order in over ${lapsedAfterDays} days` : v.hint}
            className="text-left"
          >
            <Card
              className={`h-full px-4 py-3 transition-colors ${view === v.key ? "border-foreground" : "hover:border-foreground/40"}`}
            >
              <div className="font-sans text-2xl font-medium">{counts[v.key]}</div>
              <div className="font-sans text-xs text-muted-foreground">{v.label}</div>
            </Card>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1 space-y-1">
          <label htmlFor="customer-search" className="font-sans text-xs text-muted-foreground">
            Search name, phone or email
          </label>
          <Input
            id="customer-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Fatima or 0176…"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="customer-sort" className="font-sans text-xs text-muted-foreground">
            Sort by
          </label>
          <Select value={sort} onValueChange={(v) => setSort(v as CustomerSort)}>
            <SelectTrigger id="customer-sort" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SORT_LABEL) as CustomerSort[]).map((key) => (
                <SelectItem key={key} value={key}>
                  {SORT_LABEL[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <p className="font-sans text-xs text-muted-foreground">
        Showing {rows.length} of {customers.length}
      </p>

      <div className="overflow-x-auto rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Customer</TableHead>
              <TableHead className="hidden sm:table-cell">Phone</TableHead>
              <TableHead className="hidden md:table-cell">Account</TableHead>
              <TableHead className="text-right">Orders</TableHead>
              <TableHead className="text-right">Spent</TableHead>
              <TableHead className="hidden sm:table-cell">Last order</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  {customers.length === 0 ? "No customers yet." : "Nobody matches."}
                </TableCell>
              </TableRow>
            )}
            {rows.map((c) => {
              const activity = latestActivity(c);
              return (
                <TableRow
                  key={c.id}
                  onClick={() => openCustomer(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openCustomer(c.id);
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Open customer ${c.name}`}
                  className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
                >
                  <TableCell>
                    <div className="font-medium">{c.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {c.stats.segment !== "no_orders" && (
                        <Badge
                          variant={c.stats.segment === "lapsed" ? "destructive" : "secondary"}
                          className="text-[0.65rem]"
                        >
                          {SEGMENT_LABEL[c.stats.segment]}
                        </Badge>
                      )}
                      {/* Below md the Account column is hidden, so say it here. */}
                      {!c.hasLogin && (
                        <Badge variant="outline" className="text-[0.65rem] md:hidden">
                          No account
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap sm:table-cell">
                    {c.phone}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {c.hasLogin ? (
                      "Signed up"
                    ) : (
                      <span className="text-muted-foreground">
                        Not yet{c.source === "whatsapp_import" ? " · WhatsApp" : " · staff"}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{c.stats.orderCount}</TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {c.stats.orderCount > 0 ? formatEuro(c.stats.lifetimeValueCents) : "—"}
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap sm:table-cell">
                    {activity ? (
                      <>
                        {formatDate(activity, "short")}{" "}
                        {c.stats.nextOrderDate ? (
                          <Badge className="ml-1 text-[0.65rem]">upcoming</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {relativeDay(activity, today)}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {token && (
        <CustomerDetailSheet
          customerId={openCustomerId}
          token={token}
          onClose={() => navigate({ to: "/admin/customers", search: { customer: undefined } })}
          onOpenOrder={(orderId) => navigate({ to: "/admin", search: { order: orderId } })}
        />
      )}
    </div>
  );
}

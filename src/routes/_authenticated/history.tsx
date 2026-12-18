import { createFileRoute, Link } from "@tanstack/react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";
import { useAuth } from "@/lib/auth-context";
import { fetchBoardPage, BOARD_PAGE_SIZE, customerLabel, vehicleLabel } from "@/lib/shop-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ArrowRight,
  Calendar,
  Car,
  History as HistoryIcon,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

const searchSchema = z.object({
  vehicleId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
});

export const Route = createFileRoute("/_authenticated/history")({
  validateSearch: (search) => searchSchema.parse(search),
  head: () => ({ meta: [{ title: "Service history — ClaritAuto" }] }),
  component: History,
});

function History() {
  const { can } = useAuth();
  const filters = Route.useSearch();
  const canViewHistory =
    can("ro.create") || can("reports.shop") || (Boolean(filters.vehicleId) && can("dvi.view"));
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<"all" | "archived" | "active">("all");

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const result = useInfiniteQuery({
    queryKey: ["board", "history", filters, search, scope],
    initialPageParam: 0,
    enabled: canViewHistory,
    queryFn: ({ pageParam }) => fetchBoardPage(pageParam, { ...filters, query: search, scope }),
    getNextPageParam: (last, pages) =>
      pages.length * BOARD_PAGE_SIZE < last.total ? pages.length : undefined,
  });

  if (!canViewHistory) {
    return (
      <div className="flex h-96 flex-col items-center justify-center p-6 text-center">
        <p className="text-xs text-muted-foreground">
          Service history records are restricted to service advisors and shop managers.
        </p>
      </div>
    );
  }

  const orders = result.data?.pages.flatMap((page) => page.items) ?? [];
  const total = result.data?.pages[0]?.total ?? 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 pb-20 animate-fade-in">
      {/* ── Page Header ── */}
      <div>
        <p className="label-caps text-primary">Service Audit & Records</p>
        <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
          {filters.vehicleId
            ? "Vehicle Service History"
            : filters.customerId
              ? "Customer Service History"
              : "All Service Records"}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Historical lookup across all active and completed repair orders.
        </p>
      </div>

      {/* ── Search & Filter Controls ── */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border/60 glass p-3.5 shadow-glass sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search all service records"
            className="h-10 rounded-xl border-border/50 bg-card/60 pl-8 text-xs placeholder:text-muted-foreground/70 focus-visible:ring-1 focus-visible:ring-primary"
            placeholder="Search by RO #, customer, vehicle, plate, VIN, phone…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={200}
          />
        </div>

        {/* Scope Pill Filter */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:pb-0 scrollbar-none">
          {(["all", "active", "archived"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setScope(s)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-semibold capitalize transition-all",
                scope === s
                  ? "bg-primary text-primary-foreground shadow-glow-primary/30"
                  : "border border-border/40 bg-card/40 text-muted-foreground hover:text-foreground",
              )}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Filter indicator */}
      {(filters.vehicleId || filters.customerId) && (
        <div className="flex items-center justify-between rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2 text-xs text-primary">
          <span>Filtering by specific {filters.vehicleId ? "vehicle" : "customer"} ID</span>
          <Link
            to="/history"
            search={{}}
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            <X className="h-3 w-3" /> Clear filter
          </Link>
        </div>
      )}

      {/* Status counts */}
      <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
        <span>
          {total} matching record{total === 1 ? "" : "s"} found
        </span>
        <span className="font-mono">{orders.length} loaded</span>
      </div>

      {/* ── Results List ── */}
      {result.isError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <span>Could not retrieve historical records.</span>
          <Button size="sm" variant="secondary" onClick={() => void result.refetch()}>
            <RefreshCw className="mr-1 h-3 w-3" /> Retry
          </Button>
        </div>
      )}

      {result.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">
          {orders.map((order) => (
            <article
              key={order.id}
              className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl border border-border/50 glass p-4 shadow-glass transition-all hover:border-primary/40"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-primary">
                    RO #{order.ro_number}
                  </span>
                  <span className="font-semibold text-sm text-foreground">
                    {customerLabel(order)}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                      order.is_archived
                        ? "bg-muted text-muted-foreground"
                        : "bg-success/15 text-success border border-success/30",
                    )}
                  >
                    {order.is_archived ? "Archived" : "Active"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{vehicleLabel(order)}</span>
                  {order.license_plate && (
                    <span className="rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground/80">
                      {order.license_plate}
                    </span>
                  )}
                  {order.vin && <span className="font-mono text-[11px]">· VIN {order.vin}</span>}
                </div>

                <div className="flex items-center gap-1.5 text-xs text-muted-foreground pt-0.5">
                  <Calendar className="h-3 w-3 text-primary" />
                  <span>
                    Created{" "}
                    {new Date(order.created_at!).toLocaleDateString(undefined, {
                      dateStyle: "medium",
                    })}
                  </span>
                </div>
              </div>

              <div className="shrink-0 pt-2 sm:pt-0">
                <Link
                  to="/ro/$orderId"
                  params={{ orderId: order.id! }}
                  className="inline-flex h-9 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-card px-4 text-xs font-semibold text-foreground transition-all hover:bg-primary hover:text-primary-foreground hover:border-primary shadow-xs"
                >
                  <span>View Details</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </article>
          ))}

          {!orders.length && !result.isLoading && !result.isError && (
            <div className="rounded-2xl border border-dashed border-border/60 glass p-12 text-center text-xs text-muted-foreground">
              No matching service records found. Try adjusting your query or scope filters.
            </div>
          )}
        </div>
      )}

      {/* Load More Button */}
      {result.hasNextPage && (
        <div className="pt-2 text-center">
          <Button
            variant="secondary"
            size="sm"
            disabled={result.isFetchingNextPage}
            onClick={() => void result.fetchNextPage()}
            className="rounded-xl border border-border/60 text-xs font-semibold"
          >
            {result.isFetchingNextPage ? "Loading more records..." : "Load Older Records"}
          </Button>
        </div>
      )}
    </div>
  );
}

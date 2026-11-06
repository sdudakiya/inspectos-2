import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderCard } from "@/components/board/OrderCard";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import {
  baysQuery,
  fetchBoardPage,
  BOARD_PAGE_SIZE,
  statusesQuery,
  type BoardWaitFilter,
  type BoardOrder,
} from "@/lib/shop-data";

export const Route = createFileRoute("/_authenticated/board")({
  head: () => ({
    meta: [
      { title: "Live board — ShopOS" },
      {
        name: "description",
        content: "Every repair order on the floor, by status, updating live.",
      },
      { property: "og:title", content: "Live board — ShopOS" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:description",
        content: "Every repair order on the floor, by status, updating live.",
      },
    ],
  }),
  component: Board,
});

const WAITS = ["all", "waiting", "dropoff", "shuttle", "loaner", "tow"] as const;

function useDebounced<T>(value: T, ms = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function Board() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [wait, setWait] = useState<BoardWaitFilter>("all");
  const [mobileStatusId, setMobileStatusId] = useState("");
  const term = useDebounced(q.trim());

  const statusesResult = useQuery(statusesQuery);
  const ordersResult = useInfiniteQuery({
    queryKey: ["board", "pages", wait, term],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchBoardPage(pageParam, { search: term, wait }),
    getNextPageParam: (lastPage, pages) =>
      lastPage.length === BOARD_PAGE_SIZE ? pages.length : undefined,
  });
  const baysResult = useQuery(baysQuery);
  const { data: statuses = [], isLoading: ls } = statusesResult;
  const orders = useMemo(() => ordersResult.data?.pages.flat() ?? [], [ordersResult.data]);
  const lo = ordersResult.isLoading;
  const { data: bays = [] } = baysResult;
  const loadError = statusesResult.isError || ordersResult.isError || baysResult.isError;
  const [moving, setMoving] = useState<BoardOrder | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!statuses.length) return;
    if (!statuses.some((status) => status.id === mobileStatusId)) {
      setMobileStatusId(statuses[0].id);
    }
  }, [statuses, mobileStatusId]);

  const byStatus = useMemo(() => {
    const m = new Map<string, BoardOrder[]>();
    for (const o of orders)
      m.set(o.current_status_id!, [...(m.get(o.current_status_id!) ?? []), o]);
    return m;
  }, [orders]);
  const bayById = useMemo(() => new Map(bays.map((b) => [b.id, b])), [bays]);
  const mobileStatus = statuses.find((status) => status.id === mobileStatusId) ?? statuses[0];
  const mobileOrders = mobileStatus ? (byStatus.get(mobileStatus.id) ?? []) : [];

  return (
    <div className="flex h-[calc(100dvh-7.5rem-env(safe-area-inset-bottom))] flex-col md:h-[calc(100vh-3.5rem)]">
      <div className="shrink-0 space-y-3 border-b px-3 py-3 sm:px-4 md:flex md:flex-wrap md:items-center md:gap-3 md:space-y-0">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold sm:text-2xl">Live board</h1>
          <span className="font-mono text-xs text-muted-foreground sm:text-sm">
            {orders.length}
            {ordersResult.hasNextPage ? "+ loaded" : " open"}
          </span>
          {can("ro.create") && (
            <Button className="ml-auto min-h-11 md:ml-auto md:min-h-9" onClick={() => setAdding(true)}>
              <Plus /> Check in
            </Button>
          )}
        </div>
        <div className="relative w-full md:ml-4 md:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Search repair orders"
            className="min-h-11 pl-8 md:min-h-9"
            placeholder="RO, name, plate, phone…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="-mx-3 flex gap-1 overflow-x-auto px-3 pb-1 sm:-mx-4 sm:px-4 md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0">
          {WAITS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWait(w)}
              aria-pressed={wait === w}
              className={cn(
                "min-h-10 shrink-0 rounded px-3 text-xs capitalize transition-colors md:min-h-8 md:px-2.5",
                wait === w
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-accent",
              )}
            >
              {w === "dropoff" ? "drop-off" : w}
            </button>
          ))}
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm"
        >
          <span>Could not load shop data. The board may be incomplete.</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void Promise.all([
                statusesResult.refetch(),
                ordersResult.refetch(),
                baysResult.refetch(),
              ])
            }
          >
            Retry
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col p-3 md:hidden">
        {ls || lo ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <Skeleton className="h-11 w-full shrink-0" />
            <Skeleton className="min-h-48 w-full flex-1" />
          </div>
        ) : loadError && !statuses.length ? (
          <p role="alert" className="text-sm text-destructive">
            Status columns could not be loaded.
          </p>
        ) : mobileStatus ? (
          <>
            <div className="-mx-3 mb-3 flex shrink-0 gap-2 overflow-x-auto px-3 pb-1">
              {statuses.map((status) => {
                const active = status.id === mobileStatus.id;
                const count = byStatus.get(status.id)?.length ?? 0;
                return (
                  <button
                    key={status.id}
                    type="button"
                    onClick={() => setMobileStatusId(status.id)}
                    aria-pressed={active}
                    className={cn(
                      "flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 text-sm transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "bg-card text-muted-foreground hover:bg-accent",
                    )}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: status.color_hex }}
                    />
                    {status.label}
                    <span className="font-mono text-xs opacity-80">{count}</span>
                  </button>
                );
              })}
            </div>
            <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-surface">
              <header className="flex min-h-12 shrink-0 items-center gap-2 border-b px-3">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: mobileStatus.color_hex }}
                />
                <h2 className="flex-1 truncate font-semibold uppercase tracking-wide">
                  {mobileStatus.label}
                </h2>
                <span className="font-mono text-sm text-muted-foreground">
                  {mobileOrders.length}
                </span>
              </header>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-2 pb-3">
                {mobileOrders.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    bay={order.bay_id ? bayById.get(order.bay_id) : undefined}
                    onMove={setMoving}
                    canMove={can("ro.transition")}
                  />
                ))}
                {!mobileOrders.length && (
                  <p className="px-1 py-10 text-center text-sm text-muted-foreground">
                    {term || wait !== "all" ? "No matching vehicles in this status." : "No vehicles in this status."}
                  </p>
                )}
                {ordersResult.isFetchNextPageError && (
                  <p role="alert" className="text-sm text-destructive">
                    Could not load more orders.
                  </p>
                )}
                {ordersResult.hasNextPage && (
                  <Button
                    className="min-h-11 w-full"
                    variant="secondary"
                    disabled={ordersResult.isFetchingNextPage}
                    onClick={() => void ordersResult.fetchNextPage()}
                  >
                    {ordersResult.isFetchingNextPage
                      ? "Loading…"
                      : ordersResult.isFetchNextPageError
                        ? "Retry loading more"
                        : "Load more orders"}
                  </Button>
                )}
              </div>
            </section>
          </>
        ) : null}
      </div>

      <div className="hidden min-h-0 flex-1 gap-3 overflow-x-auto p-4 md:flex">
        {ls || lo ? (
          Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-full w-72 shrink-0" />
          ))
        ) : loadError && !statuses.length ? (
          <p role="alert" className="text-sm text-destructive">
            Status columns could not be loaded.
          </p>
        ) : (
          statuses.map((s) => {
            const list = byStatus.get(s.id) ?? [];
            return (
              <section key={s.id} className="flex w-72 shrink-0 flex-col rounded-lg bg-surface">
                <header className="flex items-center gap-2 border-b px-3 py-2.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: s.color_hex }}
                  />
                  <h2 className="flex-1 truncate text-base font-semibold uppercase tracking-wide">
                    {s.label}
                  </h2>
                  <span className="font-mono text-sm text-muted-foreground">{list.length}</span>
                </header>
                <div className="flex-1 space-y-2 overflow-y-auto p-2">
                  {list.map((o) => (
                    <OrderCard
                      key={o.id}
                      order={o}
                      bay={o.bay_id ? bayById.get(o.bay_id) : undefined}
                      onMove={setMoving}
                      canMove={can("ro.transition")}
                    />
                  ))}
                  {!list.length && (
                    <p className="px-1 py-6 text-center text-xs text-muted-foreground">
                      {term || wait !== "all" ? "No matches" : "No vehicles"}
                    </p>
                  )}
                </div>
              </section>
            );
          })
        )}
        {ordersResult.isFetchNextPageError && (
          <p role="alert" className="w-64 shrink-0 self-start text-sm text-destructive">
            Could not load more orders.
          </p>
        )}
        {ordersResult.hasNextPage && (
          <Button
            className="h-fit shrink-0"
            variant="secondary"
            disabled={ordersResult.isFetchingNextPage}
            onClick={() => void ordersResult.fetchNextPage()}
          >
            {ordersResult.isFetchingNextPage
              ? "Loading…"
              : ordersResult.isFetchNextPageError
                ? "Retry loading more"
                : "Load more orders"}
          </Button>
        )}
      </div>

      <TransitionDialog order={moving} onClose={() => setMoving(null)} />
      <QuickAddDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

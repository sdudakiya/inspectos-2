import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderCard } from "@/components/board/OrderCard";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  baysQuery,
  fetchBoardPage,
  BOARD_PAGE_SIZE,
  statusesQuery,
  type BoardWaitFilter,
  type BoardOrder,
  type Status,
} from "@/lib/shop-data";
import { transitionOrder } from "@/api/shop.functions";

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
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [wait, setWait] = useState<BoardWaitFilter>("all");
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
  const [movingTargetId, setMovingTargetId] = useState<string | null>(null);
  const [pendingMoveOrderId, setPendingMoveOrderId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  function openMoveDialog(order: BoardOrder, statusId: string | null = null) {
    setMoving(order);
    setMovingTargetId(statusId);
  }

  async function selectStage(order: BoardOrder, target: Status) {
    if (!order.id || pendingMoveOrderId) return;
    const current = statuses.find((status) => status.id === order.current_status_id);
    const next = statuses.find((status) => current && status.step_order > current.step_order);
    const needsDialog =
      !next ||
      target.id !== next.id ||
      target.status_code === "IN_LABOR" ||
      target.requires_parts_vendor ||
      (target.requires_qc_signoff && target.is_terminal && order.qc_status !== "passed") ||
      (target.requires_dvi_complete && order.dvi_status !== "approved") ||
      target.time_select_mode === 2 ||
      target.time_select_mode === 4 ||
      (current?.status_code === "DVI_INSPECTION" &&
        target.step_order > current.step_order &&
        order.dvi_status !== "sent" &&
        order.dvi_status !== "approved");

    if (needsDialog) {
      openMoveDialog(order, target.id);
      return;
    }

    setPendingMoveOrderId(order.id);
    try {
      const result = await transitionOrder({
        data: {
          orderId: order.id,
          statusId: target.id,
          expectedVersion: order.row_version ?? undefined,
        },
      });
      if (!result.ok) {
        const error = parseAppError(result.error);
        toast.error(error.retryAfterSeconds ? `${error.message} (${error.retryAfterSeconds}s)` : error.message);
        if (error.code === "STALE_VERSION") {
          queryClient.invalidateQueries({ queryKey: ["board"] });
        }
        return;
      }
      toast.success(`RO #${order.ro_number} → ${target.label}`, {
        description: result.data.notified ?? undefined,
      });
      queryClient.invalidateQueries({ queryKey: ["board"] });
      queryClient.invalidateQueries({ queryKey: ["order", order.id] });
      if (target.status_code === "DVI_INSPECTION") {
        navigate({ to: "/ro/$orderId", params: { orderId: order.id } });
      }
    } catch (error) {
      toast.error(parseAppError(error).message);
    } finally {
      setPendingMoveOrderId(null);
    }
  }

  function closeMoveDialog() {
    setMoving(null);
    setMovingTargetId(null);
  }

  const byStatus = useMemo(() => {
    const m = new Map<string, BoardOrder[]>();
    for (const o of orders)
      m.set(o.current_status_id!, [...(m.get(o.current_status_id!) ?? []), o]);
    return m;
  }, [orders]);
  const bayById = useMemo(() => new Map(bays.map((b) => [b.id, b])), [bays]);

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
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="space-y-3 rounded-lg border bg-card p-3">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-56" />
                <Skeleton className="h-12 w-full" />
              </div>
            ))}
          </div>
        ) : loadError && !statuses.length ? (
          <p role="alert" className="text-sm text-destructive">
            Status columns could not be loaded.
          </p>
        ) : (
          <>
            <div className="mb-2 flex shrink-0 items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
              <span>
                {orders.length}
                {ordersResult.hasNextPage ? "+ orders loaded" : " repair orders"}
              </span>
              <span className="whitespace-nowrap">Swipe strips to see all stages →</span>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pb-3">
              {orders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  bay={order.bay_id ? bayById.get(order.bay_id) : undefined}
                  statuses={statuses}
                  isMoving={pendingMoveOrderId === order.id}
                  onSelectStage={selectStage}
                  onMove={(selectedOrder) => openMoveDialog(selectedOrder)}
                  canMove={can("ro.transition")}
                />
              ))}
              {!orders.length && (
                <p className="rounded-lg border bg-card px-3 py-10 text-center text-sm text-muted-foreground">
                  {term || wait !== "all" ? "No matching repair orders." : "No open repair orders."}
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
          </>
        )}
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
                      onSelectStage={selectStage}
                      onMove={(selectedOrder) => openMoveDialog(selectedOrder)}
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

      <TransitionDialog
        order={moving}
        initialStatusId={movingTargetId}
        onClose={closeMoveDialog}
      />
      <QuickAddDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

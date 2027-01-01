import { privatePageHead } from "@/lib/page-head";
import { ArrowDownWideNarrow } from "lucide-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDebounced } from "@/hooks/use-debounced";
import { transitionFields, useOrderTransition } from "@/hooks/use-order-transition";
import { Calendar, ClipboardCheck, Plus, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingRows, Skeleton } from "@/components/ui/skeleton";
import { OrderCard } from "@/components/board/OrderCard";
import { AppointmentCard } from "@/components/board/AppointmentCard";
import { PickupExceptions } from "@/components/board/PickupExceptions";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { appointmentCheckIn, type QuickAddInitialData } from "@/lib/checkin-validation";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery, type Row } from "@/lib/operations";
import { saveOfflineBoardSnapshot } from "@/lib/offline-board";
import { scope } from "@/lib/workspace";
import {
  baysQuery,
  approvalInboxQuery,
  boardStageHistoryQuery,
  fetchBoardPage,
  BOARD_PAGE_SIZE,
  pickupExceptionsQuery,
  statusesQuery,
  type BoardOrder,
  type Status,
} from "@/lib/shop-data";

export const Route = createFileRoute("/_authenticated/board")({
  head: () =>
    privatePageHead(
      "Live board — ClaritAuto",
      "Repair order progress and promised pickups, updating live.",
    ),
  component: Board,
});

const WAITS = ["all", "waiting", "dropoff", "shuttle", "loaner", "tow"] as const;
const WAIT_OPTIONS: Record<(typeof WAITS)[number], string> = {
  all: "All types",
  waiting: "Waiting",
  dropoff: "Drop-off",
  shuttle: "Shuttle",
  loaner: "Loaner",
  tow: "Tow-in",
};

function isAppointmentStage(stage: Status) {
  return stage.status_code === "APPT" || stage.step_order === 1;
}

function BoardSkeleton() {
  return (
    <section aria-label="Loading service board" aria-busy="true" className="load-shell grid gap-4">
      {Array.from({ length: 4 }, (_, column) => (
        <section
          key={column}
          className="flex w-full flex-col gap-3 rounded-2xl border border-border/40 bg-card/30 p-3"
        >
          <Skeleton className="h-8 w-full rounded-lg" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </section>
      ))}
    </section>
  );
}

function Board() {
  const { me, can } = useAuth();
  const [stage, setStage] = useState("");
  const [dueFirst, setDueFirst] = useState(true);
  const [searchInput, setSearchInput] = useState("");
  const search = useDebounced(searchInput.trim());
  const [wait, setWait] = useState<(typeof WAITS)[number]>("all");
  const inbox = useQuery({ ...approvalInboxQuery, enabled: can("dvi.send") });
  const statusesResult = useQuery(statusesQuery);
  const ordersResult = useInfiniteQuery({
    queryKey: ["board", "pages", search, wait],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchBoardPage(pageParam, { query: search, wait }),
    getNextPageParam: (lastPage, pages) =>
      pages.length * BOARD_PAGE_SIZE < lastPage.total ? pages.length : undefined,
  });
  const baysResult = useQuery(baysQuery);
  const appointmentsResult = useQuery(
    operationsQuery("appointments", me?.shop?.id, undefined, "arrivals"),
  );

  const { data: statuses = [] } = statusesResult;
  const orders = useMemo(
    () => ordersResult.data?.pages.flatMap((page) => page.items) ?? [],
    [ordersResult.data],
  );
  const shopId = scope?.shop ?? me?.shop?.id;
  const orderIds = useMemo(
    () => orders.flatMap((order) => (order.id ? [order.id] : [])).sort(),
    [orders],
  );
  const history = useQuery(boardStageHistoryQuery(shopId, orderIds));
  const pickups = useQuery(pickupExceptionsQuery(shopId));
  useEffect(() => {
    const userId = me?.userId;
    const shop = me?.shop;
    const fetchedAt = ordersResult.dataUpdatedAt;
    if (
      !userId ||
      !shop ||
      (scope?.shop && scope.shop !== shop.id) ||
      scope?.visit ||
      search ||
      wait !== "all" ||
      !ordersResult.data ||
      !fetchedAt
    )
      return;

    const labels = new Map(statuses.map((status) => [status.id, status.label]));
    const snapshot = {
      userId,
      shopId: shop.id,
      shopName: shop.name,
      fetchedAt,
      orders: orders.slice(0, 100).flatMap((order) =>
        order.id
          ? [
              {
                id: order.id,
                roNumber: order.ro_number ?? "Repair order",
                customerName:
                  [order.customer_first_name, order.customer_last_name].filter(Boolean).join(" ") ||
                  "Customer",
                vehicle:
                  [order.vehicle_year, order.vehicle_make, order.vehicle_model]
                    .filter(Boolean)
                    .join(" ") || "Vehicle",
                status: labels.get(order.current_status_id ?? "") ?? "Status unavailable",
                updatedAt: order.status_updated_at ?? order.created_at,
              },
            ]
          : [],
      ),
    };
    void saveOfflineBoardSnapshot(snapshot).catch(() => {
      console.warn("Offline board snapshot could not be saved.");
    });
  }, [
    me?.userId,
    me?.shop,
    ordersResult.data,
    ordersResult.dataUpdatedAt,
    orders,
    search,
    wait,
    statuses,
  ]);
  const loadingBoard = statusesResult.isLoading || ordersResult.isLoading;
  const { data: bays = [] } = baysResult;
  const appointmentsUnknown = appointmentsResult.isPending || appointmentsResult.isError;
  const loadError =
    appointmentsResult.isError ||
    statusesResult.isError ||
    ordersResult.isError ||
    baysResult.isError;
  const [moving, setMoving] = useState<{ order: BoardOrder; stageId: string } | null>(null);
  const moveTrigger = useRef<HTMLButtonElement>(null);
  const { busy: movingDirectly, submit: moveDirectly } = useOrderTransition();
  const [adding, setAdding] = useState(false);
  const [quickAddInitial, setQuickAddInitial] = useState<QuickAddInitialData | null>(null);

  // Active appointments for the "Appointment Booked" section:
  // Keep eligible arrivals on the board until an order is linked.
  const appointments = useMemo(() => {
    const list = appointmentsResult.data ?? [];
    return list.filter(
      (a) => a.kind === "service" && ["booked", "arrived"].includes(a.state) && !a.repair_order_id,
    );
  }, [appointmentsResult.data]);

  // Filter appointments according to user search and wait type
  const filteredAppointments = useMemo(() => {
    return appointments.filter((a) => {
      if (search) {
        const s = search.toLowerCase();
        const matches =
          a.title.toLowerCase().includes(s) ||
          a.phone.includes(s) ||
          (a.note && a.note.toLowerCase().includes(s));
        if (!matches) return false;
      }
      if (wait !== "all") {
        if (wait === "dropoff" && a.kind !== "service") return false;
        if (wait !== "dropoff") return false;
      }
      return true;
    });
  }, [appointments, search, wait]);

  const handleCheckInAppointment = (appointment: Row<"appointments">) => {
    setQuickAddInitial(appointmentCheckIn(appointment));
    setAdding(true);
  };

  const statusById = useMemo(() => new Map(statuses.map((s) => [s.id, s])), [statuses]);
  function selectOrderStage(order: BoardOrder, target: Status, trigger: HTMLButtonElement) {
    const current = statusById.get(order.current_status_id ?? "");
    if (!order.id || !current || movingDirectly || !can("ro.transition")) return;
    const fields = transitionFields(order, target);
    const dviBlocked =
      current.status_code === "DVI_INSPECTION" &&
      target.step_order > current.step_order &&
      order.dvi_status !== "sent" &&
      order.dvi_status !== "approved";
    if (
      fields.askEta ||
      fields.startsLabor ||
      fields.needsQc ||
      fields.failedCheck ||
      (fields.needsVendor && !order.parts_vendor_id) ||
      dviBlocked
    ) {
      moveTrigger.current = trigger;
      setMoving({ order, stageId: target.id });
      return;
    }
    void moveDirectly(order, target, {
      p_order: order.id,
      p_status: target.id,
      p_expected_version: order.row_version ?? undefined,
    });
  }
  const selected = statusById.get(stage);
  const visibleOrders = useMemo(() => {
    const matching = orders.filter((order) => !selected || order.current_status_id === selected.id);
    if (dueFirst)
      matching.sort((a, b) => {
        const aDue = !a.is_collected && a.eta_due_at ? Date.parse(a.eta_due_at) : Infinity;
        const bDue = !b.is_collected && b.eta_due_at ? Date.parse(b.eta_due_at) : Infinity;
        return aDue - bDue;
      });
    return matching;
  }, [orders, selected, dueFirst]);
  const bayById = useMemo(() => new Map(bays.map((b) => [b.id, b])), [bays]);

  function startCheckIn() {
    setQuickAddInitial(null);
    setAdding(true);
  }

  const canCheckIn = can("ro.create");
  const canSchedule = canCheckIn || can("ro.assign_bay");
  const { fetchNextPage, isFetchingNextPage, hasNextPage } = ordersResult;
  const isFiltered = !!(selected || search || wait !== "all");
  const includesAppointments = !selected || isAppointmentStage(selected);
  const appointmentCount = includesAppointments ? filteredAppointments.length : 0;
  const orderCount = selected ? visibleOrders.length : (ordersResult.data?.pages[0]?.total ?? 0);
  const count = orderCount + appointmentCount;
  const countLabel = isFiltered ? "matching" : "active";
  const partialCount =
    hasNextPage || ordersResult.isError || (includesAppointments && appointmentsUnknown);
  const countText =
    !selected && hasNextPage
      ? `${orders.length + appointmentCount} of ${count} ${countLabel} loaded`
      : `${count} ${countLabel}${partialCount ? " loaded" : ""}`;

  return (
    <div className="service-board flex min-h-full flex-col">
      {/* ── Control bar ─────────────────────────────────── */}
      <div className="board-controls shrink-0">
        <div className="flex flex-col gap-3 sm:gap-4">
          <header className="board-title flex items-center justify-between gap-3 rounded-2xl px-4 py-3 sm:px-6 sm:py-5">
            <div className="min-w-0">
              <h1>Service board</h1>
              {!loadingBoard && <p className="mt-1 text-xs tabular-nums">{countText}</p>}
            </div>

            <nav aria-label="Workshop actions" className="flex shrink-0 items-center gap-2">
              {canSchedule && (
                <Link
                  to="/schedule"
                  className="hidden min-h-11 items-center gap-2 rounded-lg border border-white/20 px-3 text-sm font-medium text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:inline-flex"
                >
                  <Calendar size={16} strokeWidth={1.5} aria-hidden />
                  Schedule
                </Link>
              )}
              {canCheckIn && <CheckInButton onStart={startCheckIn} />}
            </nav>
          </header>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="relative col-span-full min-w-0 lg:col-span-1">
              <Search
                className="absolute left-3 top-3.5 size-4 text-muted-foreground"
                strokeWidth={1.5}
                aria-hidden
              />
              <Input
                className="h-11 pl-9"
                aria-label="Search orders and appointments"
                placeholder="Search orders and appointments"
                value={searchInput}
                onChange={(e) => setSearchInput(e.currentTarget.value)}
              />
            </div>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Stage
              <select
                value={selected?.id ?? ""}
                onChange={(e) => setStage(e.target.value)}
                className="board-select h-11 w-full min-w-0 border border-input bg-card px-2 text-sm text-foreground"
              >
                <option value="">All stages</option>
                {statuses.map((status) => (
                  <option key={status.id} value={status.id}>
                    {status.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Wait type
              <select
                value={wait}
                onChange={(e) => setWait(e.target.value as typeof wait)}
                className="board-select h-11 w-full min-w-0 border border-input bg-card px-2 text-sm text-foreground"
              >
                {WAITS.map((w) => (
                  <option key={w} value={w}>
                    {WAIT_OPTIONS[w]}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="board-pickup-sort px-2 text-xs shadow-none aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-accent-foreground sm:px-3 sm:text-sm"
              onClick={() => setDueFirst(!dueFirst)}
              aria-describedby="board-pickup-sort"
              aria-pressed={dueFirst}
            >
              <ArrowDownWideNarrow className="hidden sm:block" strokeWidth={1.5} aria-hidden />
              Pickup first
            </Button>
            <span id="board-pickup-sort" className="sr-only">
              Sort loaded repair orders by earliest promised pickup time
            </span>
          </div>
          {dueFirst && hasNextPage && (
            <p role="status" className="text-xs text-muted-foreground">
              Pickup sorting applies to loaded orders
            </p>
          )}
        </div>
      </div>

      {/* ── Approval notification banner ────────────────── */}
      {!!inbox.data?.count && (
        <div className="shrink-0 border-b border-secondary/30 bg-secondary/10 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-foreground">
              <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden />
              <span className="font-semibold">
                {inbox.data.count} customer decision{inbox.data.count === 1 ? "" : "s"} ready for
                review
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {inbox.data.items.slice(0, 4).map((item) => (
                <Link
                  key={item.id}
                  to="/ro/$orderId"
                  params={{ orderId: item.repair_order_id }}
                  search={{ inspectionId: item.id }}
                  className="rounded-md border border-secondary/40 bg-secondary/20 px-2 py-0.5 font-medium text-foreground transition-colors hover:bg-secondary/30"
                >
                  RO #{item.repair_order_id.slice(0, 6)} (v{item.version})
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Load error banner ───────────────────────────── */}
      {loadError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-xs text-destructive"
        >
          <span>Could not sync with shop floor. Some orders may be temporarily unavailable.</span>
          <Button
            size="sm"
            variant="secondary"
            className="h-7 text-xs"
            onClick={() =>
              void Promise.all([
                statusesResult.refetch(),
                ordersResult.refetch(),
                baysResult.refetch(),
                appointmentsResult.refetch(),
              ])
            }
          >
            <RefreshCw className="mr-1 h-3 w-3" />
            Retry
          </Button>
        </div>
      )}

      <div className="board-lanes flex-1 space-y-3">
        {loadingBoard ? (
          <BoardSkeleton />
        ) : (
          <>
            <PickupExceptions
              orders={pickups.data ?? []}
              pending={pickups.isPending}
              failed={pickups.isError}
              retry={() => void pickups.refetch()}
            />
            <section aria-labelledby="dispatch-title" className="space-y-2">
              <header className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="dispatch-title" className="text-sm font-semibold">
                  Repair orders
                </h2>
                {visibleOrders.length > 0 && (
                  <ul aria-label="Stage key" className="flex flex-wrap gap-1">
                    <li
                      className="board-stage-step rounded border px-1.5 py-0.5 text-xs"
                      data-state="current"
                    >
                      Current
                    </li>
                    <li
                      className="board-stage-step rounded border px-1.5 py-0.5 text-xs"
                      data-state="visited"
                    >
                      Reached
                    </li>
                    <li
                      className="board-stage-step rounded border px-1.5 py-0.5 text-xs"
                      data-state="skipped"
                    >
                      Skipped
                    </li>
                    <li
                      className="board-stage-step rounded border px-1.5 py-0.5 text-xs"
                      data-state="inactive"
                    >
                      Inactive
                    </li>
                  </ul>
                )}
              </header>
              {history.isError && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <p role="status">Stage history could not be refreshed.</p>
                  <Button variant="outline" size="sm" onClick={() => void history.refetch()}>
                    Retry history
                  </Button>
                </div>
              )}
              {!statuses.length && (
                <p className="text-sm text-muted-foreground">
                  {statusesResult.isError
                    ? "Stages could not be loaded."
                    : "No stages available. Ask a manager to check the pipeline in Settings."}
                </p>
              )}
              {visibleOrders.map((o) => (
                <OrderCard
                  key={o.id}
                  order={o}
                  bay={o.bay_id ? bayById.get(o.bay_id) : undefined}
                  onSelectStage={(target, trigger) => selectOrderStage(o, target, trigger)}
                  canMove={can("ro.transition") && !o.is_archived && !movingDirectly}
                  canReopen={can("ro.reopen")}
                  stages={statuses}
                  transitions={o.id ? history.data?.[o.id] : undefined}
                  nextAction={
                    me?.role === "quality_analyst"
                      ? { label: "Open QC", tab: "work" }
                      : me?.role === "parts_specialist"
                        ? { label: "Open parts", tab: "parts" }
                        : can("repair.perform") && !can("dvi.edit")
                          ? {
                              label: o.qc_status === "failed" ? "View rework" : "Open repair work",
                              tab: "work",
                            }
                          : statusById.get(o.current_status_id ?? "")?.status_code ===
                              "QUALITY_CONTROL"
                            ? { label: "Open QC", tab: "work" }
                            : statusById.get(o.current_status_id ?? "")?.status_code ===
                                "WAITING_PARTS"
                              ? { label: "Open parts", tab: "parts" }
                              : o.dvi_status === "sent"
                                ? { label: "Awaiting customer approval", tab: "inspection" }
                                : statusById.get(o.current_status_id ?? "")?.status_code ===
                                    "DVI_INSPECTION"
                                  ? { label: "Open inspection", tab: "inspection" }
                                  : undefined
                  }
                />
              ))}
              {!visibleOrders.length && !hasNextPage && !ordersResult.isError && (
                <p className="rounded-lg border border-border bg-card p-3 text-sm text-muted-foreground">
                  {search || wait !== "all"
                    ? "No vehicles match these filters"
                    : selected
                      ? "No repair orders in this stage"
                      : "No active repair orders"}
                </p>
              )}
              {hasNextPage && (
                <footer className="flex justify-center p-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="rounded-xl border border-border/60"
                    onClick={() => void fetchNextPage()}
                    disabled={isFetchingNextPage}
                  >
                    {isFetchingNextPage ? "Loading…" : "Load more orders"}
                  </Button>
                </footer>
              )}
            </section>
            {includesAppointments && statuses.some(isAppointmentStage) && (
              <section aria-labelledby="board-appointments" className="space-y-2">
                <header className="flex items-center justify-between gap-2">
                  <h2 id="board-appointments" className="text-sm font-semibold">
                    {statuses.find(isAppointmentStage)?.label}
                  </h2>
                  {canCheckIn && (
                    <Link
                      to="/schedule"
                      className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-primary hover:underline"
                    >
                      + Book
                    </Link>
                  )}
                </header>
                {appointmentsUnknown ? (
                  appointmentsResult.isError ? (
                    <p role="status">Appointments unavailable. Retry above.</p>
                  ) : (
                    <LoadingRows label="Loading appointments" count={1} variant="appointment" />
                  )
                ) : (
                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    {filteredAppointments.map((appointment) => (
                      <AppointmentCard
                        key={appointment.id}
                        appointment={appointment}
                        bayName={
                          appointment.bay_id ? bayById.get(appointment.bay_id)?.name : undefined
                        }
                        onCheckIn={handleCheckInAppointment}
                        canCheckIn={canCheckIn}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>

      {/* Floating Dialogs */}
      <TransitionDialog
        order={moving?.order ?? null}
        targetStatusId={moving?.stageId}
        onClose={() => setMoving(null)}
        onCloseAutoFocus={(event) => {
          const trigger = moveTrigger.current;
          if (!trigger?.isConnected) return;
          event.preventDefault();
          (trigger.disabled ? trigger.closest("ol") : trigger)?.focus();
        }}
      />
      <QuickAddDialog
        open={adding}
        onClose={() => {
          setAdding(false);
          setQuickAddInitial(null);
        }}
        initialData={quickAddInitial}
      />
    </div>
  );
}

function CheckInButton({ onStart }: { onStart: () => void }) {
  return (
    <Button
      type="button"
      onClick={onStart}
      className="board-check-in min-h-11 gap-2 px-3 text-sm shadow-none!"
    >
      <Plus size={16} strokeWidth={1.5} aria-hidden />
      Check in
    </Button>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ClipboardCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderCard } from "@/components/board/OrderCard";
import { AppointmentCard } from "@/components/board/AppointmentCard";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { appointmentCheckIn, type QuickAddInitialData } from "@/lib/checkin-validation";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery, type Row } from "@/lib/operations";
import { cn } from "@/lib/utils";
import {
  baysQuery,
  approvalInboxQuery,
  fetchBoardPage,
  BOARD_PAGE_SIZE,
  statusesQuery,
  type BoardOrder,
} from "@/lib/shop-data";

export const Route = createFileRoute("/_authenticated/board")({
  head: () => ({
    meta: [
      { title: "Live board — ClaritAuto" },
      {
        name: "description",
        content: "Every repair order on the floor, by status, updating live.",
      },
      { property: "og:title", content: "Live board — ClaritAuto" },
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
const WAIT_LABELS = {
  all: "All visits",
  waiting: "Waiting",
  dropoff: "Drop-off",
  shuttle: "Shuttle",
  loaner: "Loaner",
  tow: "Tow-in",
};

function Board() {
  const { me, can } = useAuth();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [wait, setWait] = useState<(typeof WAITS)[number]>("all");
  const [collapsedSwimlanes, setCollapsedSwimlanes] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q]);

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
  const appointmentsResult = useQuery(operationsQuery("appointments", me?.shop?.id));

  const { data: statuses = [], isLoading: ls } = statusesResult;
  const orders = useMemo(
    () => ordersResult.data?.pages.flatMap((page) => page.items) ?? [],
    [ordersResult.data],
  );
  const lo = ordersResult.isLoading;
  const { data: bays = [] } = baysResult;
  const loadError = statusesResult.isError || ordersResult.isError || baysResult.isError;
  const [moving, setMoving] = useState<BoardOrder | null>(null);
  const [adding, setAdding] = useState(false);
  const [quickAddInitial, setQuickAddInitial] = useState<QuickAddInitialData | null>(null);

  // Active appointments for the "Appointment Booked" column:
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

  const byStatus = useMemo(() => {
    const m = new Map<string, BoardOrder[]>();
    for (const o of orders) {
      if (o.current_status_id) {
        m.set(o.current_status_id, [...(m.get(o.current_status_id) ?? []), o]);
      }
    }
    return m;
  }, [orders]);
  const bayById = useMemo(() => new Map(bays.map((b) => [b.id, b])), [bays]);

  const totalMatching = (ordersResult.data?.pages[0]?.total ?? 0) + filteredAppointments.length;

  const toggleSwimlane = (statusId: string) => {
    setCollapsedSwimlanes((prev) => ({
      ...prev,
      [statusId]: !prev[statusId],
    }));
  };

  const jumpToStage = (statusId: string) => {
    setCollapsedSwimlanes((current) => ({ ...current, [statusId]: false }));
    document
      .getElementById(`stage-${statusId}`)
      ?.scrollIntoView({ block: "nearest", inline: "start", behavior: "instant" });
  };

  return (
    <div className="workshop-board flex h-full min-h-0 flex-col">
      {/* ── Control bar ─────────────────────────────────── */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-5 sm:px-6">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground lg:text-3xl">
                  Live Board
                </h1>
                <span className="inline-flex items-center rounded-md border border-border bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
                  {totalMatching} active
                </span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Every vehicle. A clear next step.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Link
                to="/schedule"
                className="hidden sm:inline-flex h-10 items-center gap-2 rounded-md border border-border px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted"
              >
                <Calendar className="h-4 w-4 text-primary" />
                Schedule
              </Link>
              {can("ro.create") && (
                <Button
                  onClick={() => {
                    setQuickAddInitial(null);
                    setAdding(true);
                  }}
                  className="hidden sm:inline-flex h-10 items-center gap-2 rounded-md px-4 text-sm font-semibold"
                >
                  <Plus className="h-4 w-4" />
                  Check in
                </Button>
              )}
            </div>
          </div>

          {/* Search & Wait Type filters */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-10 rounded-md border-border bg-background pl-9 text-sm placeholder:text-muted-foreground"
                placeholder="RO #, customer, plate, phone…"
                aria-label="Search repair orders"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>

            {/* Horizontally scrolling pill filters */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:pb-0 scrollbar-none">
              {WAITS.map((w) => {
                const active = wait === w;
                return (
                  <button
                    key={w}
                    onClick={() => setWait(w)}
                    aria-pressed={active}
                    className={cn(
                      "min-h-10 shrink-0 rounded-md px-3 py-2 text-xs font-medium transition-colors",
                      active
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {WAIT_LABELS[w]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-6"
        aria-live="polite"
      >
        <span>
          {orders.length} vehicles loaded · {filteredAppointments.length} scheduled arrivals
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
          {loadError ? "Connection needs attention" : "Live updates enabled"}
        </span>
      </div>

      {!ls && !lo && !loadError && (
        <div className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-3 sm:hidden">
          <label
            htmlFor="mobile-stage"
            className="shrink-0 text-xs font-medium text-muted-foreground"
          >
            Jump to stage
          </label>
          <select
            id="mobile-stage"
            aria-label="Jump to workshop stage"
            value=""
            onChange={(event) => jumpToStage(event.target.value)}
            className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="" disabled>
              Choose a stage
            </option>
            {statuses.map((status) => (
              <option key={status.id} value={status.id}>
                {status.label} (
                {(byStatus.get(status.id)?.length ?? 0) +
                  (status.status_code === "APPT" || status.step_order === 1
                    ? filteredAppointments.length
                    : 0)}
                )
              </option>
            ))}
          </select>
        </div>
      )}

      {!ls && !lo && !loadError && (
        <nav
          aria-label="Jump to workshop stage"
          className="hidden shrink-0 gap-px border-b border-border bg-background sm:grid sm:grid-cols-4 xl:grid-cols-7"
        >
          {statuses.map((status) => {
            const isAppointment = status.status_code === "APPT" || status.step_order === 1;
            const count =
              (byStatus.get(status.id)?.length ?? 0) +
              (isAppointment ? filteredAppointments.length : 0);
            return (
              <button
                key={status.id}
                type="button"
                className="flex min-h-14 items-center justify-between gap-3 bg-background px-4 py-2 text-left text-xs transition-colors hover:bg-muted focus-visible:relative focus-visible:z-10"
                onClick={() => jumpToStage(status.id)}
              >
                <span className="leading-snug text-muted-foreground">{status.label}</span>
                <span
                  className={cn(
                    "text-lg font-semibold",
                    count ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* ── Approval notification banner ────────────────── */}
      {!!inbox.data?.count && (
        <div className="shrink-0 border-b border-secondary/30 bg-secondary/10 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-secondary">
              <ClipboardCheck className="h-4 w-4 shrink-0" />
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
              ])
            }
          >
            <RefreshCw className="mr-1 h-3 w-3" />
            Retry
          </Button>
        </div>
      )}

      {/* ── Kanban Columns / Responsive View ────────────── */}
      <div
        className="flex-1 min-h-0 overflow-auto p-4 sm:p-6"
        aria-label="Repair order status lanes"
      >
        {ls || lo ? (
          <div className="flex gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="flex w-72 shrink-0 flex-col gap-3 rounded-2xl border border-border/40 bg-card/30 p-3"
              >
                <Skeleton className="h-8 w-full rounded-lg" />
                <Skeleton className="h-28 w-full rounded-xl" />
                <Skeleton className="h-28 w-full rounded-xl" />
              </div>
            ))}
          </div>
        ) : loadError && !statuses.length ? (
          <div className="flex h-64 flex-col items-center justify-center text-center">
            <p role="alert" className="text-sm font-medium text-destructive">
              Status columns could not be loaded.
            </p>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-start gap-4 pb-12 lg:pb-0">
            {statuses.map((s) => {
              const isApptColumn = s.status_code === "APPT" || s.step_order === 1;
              const list = byStatus.get(s.id) ?? [];
              const apptList = isApptColumn ? filteredAppointments : [];
              const columnTotal = list.length + apptList.length;
              const isCollapsed = !!collapsedSwimlanes[s.id];

              return (
                <section
                  key={s.id}
                  id={`stage-${s.id}`}
                  className={cn(
                    "workshop-lane flex w-full shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface/50",
                    columnTotal ? "lg:w-80" : "lg:w-44",
                  )}
                >
                  {/* Column Header */}
                  <header className="flex items-center gap-2.5 border-b border-border bg-card px-4 py-3">
                    <span
                      className="h-2 w-2 shrink-0 rounded-sm"
                      style={{ backgroundColor: s.color_hex || "var(--primary)" }}
                    />
                    <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">
                      <span className="hidden lg:inline">{s.label}</span>
                      <button
                        type="button"
                        className="flex min-h-10 w-full items-center gap-2 text-left lg:hidden"
                        onClick={() => toggleSwimlane(s.id)}
                        aria-expanded={!isCollapsed}
                        aria-controls={`lane-${s.id}`}
                      >
                        {s.label}
                        {isCollapsed ? (
                          <ChevronRight className="ml-auto h-4 w-4 shrink-0" />
                        ) : (
                          <ChevronDown className="ml-auto h-4 w-4 shrink-0" />
                        )}
                      </button>
                    </h2>

                    {isApptColumn && can("ro.create") && (
                      <Link
                        to="/schedule"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex min-h-9 items-center rounded-md px-2 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                      >
                        + Book
                      </Link>
                    )}

                    <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
                      {columnTotal}
                    </span>
                  </header>

                  {/* Card Container (collapsible on mobile, always visible on desktop) */}
                  <div
                    id={`lane-${s.id}`}
                    className={cn(
                      "flex-1 space-y-3 p-3 overflow-y-auto max-h-[calc(100dvh-320px)]",
                      isCollapsed && "hidden lg:block",
                    )}
                  >
                    {/* Render active booked/arrived appointments in the appointment column */}
                    {apptList.map((a) => (
                      <AppointmentCard
                        key={`appt-${a.id}`}
                        appointment={a}
                        bayName={a.bay_id ? bayById.get(a.bay_id)?.name : undefined}
                        onCheckIn={handleCheckInAppointment}
                        canCheckIn={can("ro.create")}
                      />
                    ))}

                    {/* Render repair orders */}
                    {list.map((o) => (
                      <OrderCard
                        key={o.id}
                        order={o}
                        bay={o.bay_id ? bayById.get(o.bay_id) : undefined}
                        onMove={setMoving}
                        canMove={can("ro.transition")}
                        nextAction={
                          s.status_code === "QUALITY_CONTROL"
                            ? { label: "Open QC", tab: "work" }
                            : s.status_code === "WAITING_PARTS"
                              ? { label: "Open parts", tab: "parts" }
                              : o.dvi_status === "sent"
                                ? { label: "Awaiting customer approval", tab: "inspection" }
                                : s.status_code === "DVI_INSPECTION"
                                  ? { label: "Open inspection / advisor review", tab: "inspection" }
                                  : undefined
                        }
                      />
                    ))}

                    {!columnTotal && (
                      <div className="flex min-h-32 flex-col items-center justify-center px-3 py-6 text-center text-sm text-muted-foreground">
                        <Layers className="mb-3 h-5 w-5 opacity-60" aria-hidden="true" />
                        No vehicles in this stage
                      </div>
                    )}
                  </div>
                </section>
              );
            })}

            {/* Next page loader */}
            {ordersResult.hasNextPage && (
              <div className="flex shrink-0 items-center justify-center p-4">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={ordersResult.isFetchingNextPage}
                  onClick={() => void ordersResult.fetchNextPage()}
                  className="rounded-xl border border-border/60 text-xs font-semibold"
                >
                  {ordersResult.isFetchingNextPage ? "Loading..." : "Load more orders"}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating Dialogs */}
      <TransitionDialog order={moving} onClose={() => setMoving(null)} />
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

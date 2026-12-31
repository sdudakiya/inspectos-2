import { useRuntime } from "@/lib/admin";
import { operationsQuery } from "@/lib/operations";
import { CorrectOrderIdentity } from "@/components/operations/CorrectOrderIdentity";
import { RepairWorkPanel } from "@/components/operations/RepairWorkPanel";
import { PartsPanel } from "@/components/operations/PartsPanel";
import { CoordinationPanel } from "@/components/operations/CoordinationPanel";
import { invoiceStatus } from "@/lib/invoice-status";
import { BillingPanel } from "@/components/operations/BillingPanel";
import { createFileRoute, Link, useNavigate, useBlocker } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Car,
  CheckCircle2,
  Clock,
  FileText,
  History,
  Layers,
  MessageSquare,
  Package,
  Phone,
  Receipt,
  User,
  Warehouse,
  Wrench,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LoadingRows, Skeleton } from "@/components/ui/skeleton";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { InspectionPanel } from "@/components/ro/InspectionPanel";
import { DocumentsPanel } from "@/components/ro/DocumentsPanel";
import { ServicePanel } from "@/components/ro/ServicePanel";
import { MessagesPanel } from "@/components/ro/MessagesPanel";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import { formatPhone } from "@/lib/phone";
import { etaState, formatDuration, useNow } from "@/lib/time";
import { assignAdvisor } from "@/api/shop.functions";
import {
  ACTIVITY_PAGE_SIZE,
  baysQuery,
  fetchHistoryPage,
  orderQuery,
  staffQuery,
  statusesQuery,
  customerLabel,
  vehicleLabel,
} from "@/lib/shop-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/ro/$orderId")({
  validateSearch: (search) =>
    z
      .object({
        inspectionId: z.string().uuid().optional(),
        tab: z
          .enum([
            "inspection",
            "work",
            "parts",
            "coordination",
            "service",
            "billing",
            "documents",
            "messages",
            "history",
          ])
          .optional(),
      })
      .parse(search),
  head: () => ({
    meta: [
      { title: "Repair order — ClaritAuto" },
      {
        name: "description",
        content: "Repair order details, inspection, customer messages and history.",
      },
      { property: "og:title", content: "Repair order — ClaritAuto" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:description",
        content: "Repair order details, inspection, customer messages and history.",
      },
    ],
  }),
  component: OrderPage,
});

function OrderPage() {
  const { orderId } = Route.useParams();
  const { inspectionId, tab: requestedTab } = Route.useSearch();
  const [pendingEdits, setPendingEdits] = useState(false);
  const { can, me } = useAuth();
  const tab =
    requestedTab ??
    (["technician", "quality_analyst"].includes(me?.role ?? "") ? "work" : "inspection");
  const tabStrip = useRef<HTMLDivElement>(null);

  useBlocker({
    shouldBlockFn: () =>
      pendingEdits &&
      !confirm("Leave the inspection and discard unsaved changes or pending uploads?"),
    enableBeforeUnload: pendingEdits,
  });

  const canInspection = can("dvi.view") || can("dvi.edit") || can("dvi.send");
  const baysEnabled = useRuntime().data?.features?.bays !== false;
  const canWork = can("repair.perform") || can("qc.signoff") || can("ro.assign_bay");
  const canParts = can("parts.manage") || can("ro.transition");
  const canCoordination = can("messages.view") || can("messages.send") || can("ro.create");
  const canBill = can("reports.shop");
  const canDocuments =
    can("dvi.view") || can("dvi.edit") || can("ro.create") || can("reports.shop");
  const canService = can("dvi.send") || can("messages.send") || can("reports.shop");
  const canMessages = can("messages.view");
  const canHistory = can("board.view");
  const availableTabs = [
    ...(canInspection ? (["inspection"] as const) : []),
    ...(canWork ? (["work"] as const) : []),
    ...(canParts ? (["parts"] as const) : []),
    ...(canCoordination ? (["coordination"] as const) : []),
    ...(canBill ? (["billing"] as const) : []),
    ...(canDocuments ? (["documents"] as const) : []),
    ...(canService ? (["service"] as const) : []),
    ...(canMessages ? (["messages"] as const) : []),
    ...(canHistory ? (["history"] as const) : []),
  ];
  const resolvedTab = availableTabs.includes(tab as (typeof availableTabs)[number])
    ? tab
    : (availableTabs[0] ?? "history");
  const invoices = useQuery(
    operationsQuery("invoices", canBill ? me?.shop?.id : undefined, orderId),
  );
  const qc = useQueryClient();
  const navigate = useNavigate();
  const now = useNow();

  const orderResult = useQuery(orderQuery(orderId));
  const loadedOrderId = orderResult.data?.id;
  useEffect(() => {
    const strip = tabStrip.current;
    const active = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!strip || !active) return;
    const visible = strip.getBoundingClientRect();
    const button = active.getBoundingClientRect();
    if (button.left < visible.left || button.right > visible.right) {
      strip.scrollLeft += (button.left + button.right - visible.left - visible.right) / 2;
    }
  }, [tab, loadedOrderId, canBill]);
  const statusesResult = useQuery(statusesQuery);
  const baysResult = useQuery(baysQuery);
  const staffResult = useQuery(staffQuery);
  const historyResult = useInfiniteQuery({
    queryKey: ["history", orderId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchHistoryPage(orderId, pageParam),
    getNextPageParam: (lastPage, pages) =>
      lastPage.length === ACTIVITY_PAGE_SIZE ? pages.length : undefined,
  });

  const { data: order, isLoading } = orderResult;
  const { data: statuses = [] } = statusesResult;
  const { data: bays = [] } = baysResult;
  const { data: staff = [] } = staffResult;
  const history = historyResult.data?.pages.flat() ?? [];
  const loadError =
    orderResult.isError || statusesResult.isError || baysResult.isError || staffResult.isError;
  const [moving, setMoving] = useState(false);
  const [resumeRepairs, setResumeRepairs] = useState(false);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        <Skeleton className="h-6 w-32 rounded-lg" />
        <Skeleton className="h-32 w-full rounded-2xl" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="m-6 flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive"
      >
        <span>Could not load this repair order or its related shop data.</span>
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            void Promise.all([
              orderResult.refetch(),
              statusesResult.refetch(),
              baysResult.refetch(),
              staffResult.refetch(),
              historyResult.refetch(),
            ])
          }
        >
          Retry
        </Button>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="flex h-96 flex-col items-center justify-center p-6 text-center">
        <h2 className="font-display text-2xl font-bold">Repair order not found</h2>
        <p className="mt-2 text-xs text-muted-foreground">
          The requested record may have been archived or removed.
        </p>
        <Link
          to="/board"
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Return to Board
        </Link>
      </div>
    );
  }

  const status = statuses.find((s) => s.id === order.current_status_id);
  const statusName = (id: unknown) => statuses.find((s) => s.id === id)?.label ?? "—";
  const eta = etaState(order.eta_due_at, now);
  const techs = staff.filter(
    (s) => s.is_active && ["technician", "owner", "mso_admin"].includes(s.role),
  );
  const advisors = staff.filter(
    (s) => s.is_active && ["advisor", "owner", "mso_admin"].includes(s.role),
  );

  return (
    <div className="page max-w-5xl space-y-5 animate-fade-in">
      {/* ── Top back link & breadcrumbs ── */}
      <div className="flex items-center justify-between">
        <Link
          to="/board"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Board</span>
        </Link>
        <span className="font-mono text-xs text-muted-foreground">
          Updated{" "}
          {new Date(order.status_updated_at ?? order.created_at ?? Date.now()).toLocaleTimeString(
            [],
            { hour: "2-digit", minute: "2-digit" },
          )}
        </span>
      </div>

      {/* ── RO Header Hero Card ── */}
      <section className="order-cover relative overflow-hidden ticket">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-md border border-primary/30 bg-primary/10 px-2.5 py-0.5 font-mono text-xs font-bold text-primary">
                RO #{order.ro_number}
              </span>
              <span className="rounded-full bg-secondary/15 border border-secondary/30 px-2.5 py-0.5 text-xs font-semibold text-foreground">
                {order.wait_type}
              </span>
              {order.keytag && (
                <span className="rounded-full bg-muted/70 px-2 py-0.5 font-mono text-xs text-muted-foreground">
                  Key: {order.keytag}
                </span>
              )}
            </div>

            <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
              {vehicleLabel(order) || "Vehicle details pending"}
            </h1>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{customerLabel(order)}</span>
              {order.license_plate && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground/90">
                  {order.license_plate}
                </span>
              )}
              {order.vin && <span className="font-mono">· VIN {order.vin}</span>}
              <span>· {formatPhone(order.customer_phone)}</span>
            </div>

            {/* Quick history links */}
            {(can("dvi.view") || can("ro.create") || can("reports.shop")) && (
              <div className="flex flex-wrap gap-3 pt-1 text-xs text-primary">
                <Link
                  to="/history"
                  search={{ vehicleId: order.vehicle_id! }}
                  className="hover:underline flex items-center gap-1 font-medium"
                >
                  <Car className="h-3 w-3" /> Vehicle service history
                </Link>
                {(can("ro.create") || can("reports.shop")) && (
                  <Link
                    to="/history"
                    search={{ customerId: order.customer_id! }}
                    className="hover:underline flex items-center gap-1 font-medium"
                  >
                    <User className="h-3 w-3" /> Customer history
                  </Link>
                )}
              </div>
            )}

            {order.concern && (
              <div className="mt-3 rounded-xl border border-border/40 bg-card/40 p-3 text-xs leading-relaxed text-muted-foreground">
                <span className="font-semibold text-foreground/90">Customer Concern: </span>
                {order.concern}
              </div>
            )}
          </div>

          {/* Action CTAs */}
          <div className="flex flex-wrap items-center gap-2">
            {order.is_archived && (
              <span className="rounded border px-3 py-1 text-sm">Archived</span>
            )}
            {!order.is_archived &&
              (!status?.is_terminal || can("ro.reopen")) &&
              can("ro.transition") && (
                <Button
                  onClick={() => setMoving(true)}
                  className="h-9 gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-glow-primary transition-all active:scale-95"
                >
                  <span>Move Status</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              )}

            {!order.is_archived && can("ro.archive") && (
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  if (!confirm(`Archive RO #${order.ro_number}? It will leave the board.`)) return;
                  const { error } = await supabase.rpc("archive_order", { p_order: order.id! });
                  if (error) return toast.error(parseAppError(error).message);
                  qc.invalidateQueries({ queryKey: ["board"] });
                  qc.invalidateQueries({ queryKey: ["order", orderId] });
                  qc.invalidateQueries({ queryKey: ["history", orderId] });
                  navigate({ to: "/board" });
                }}
                className="h-9 gap-1.5 rounded-xl border border-border/50 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <Archive className="h-3.5 w-3.5" />
                <span>Archive</span>
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* ── Floor Metrics & Assignment Controls ── */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {/* Status */}
        <Stat label="Current Status">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: status?.color_hex || "var(--primary)" }}
            />
            <span className="truncate font-semibold">
              {order.is_collected ? "Vehicle collected" : status?.label}
            </span>
          </span>
        </Stat>

        {/* Time in Status */}
        <Stat label="Time in Status">
          <span className="font-mono font-medium">
            {formatDuration((now - new Date(order.status_updated_at!).getTime()) / 1000)}
          </span>
        </Stat>

        {/* Promised ETA */}
        <Stat label={order.is_collected ? "Pickup" : "Promised pickup"}>
          <span
            className={cn(
              "font-mono font-medium",
              !order.is_collected && eta?.tone === "late" && "text-destructive",
              !order.is_collected && eta?.tone === "soon" && "text-warning",
            )}
          >
            {order.is_collected ? "Complete" : (eta?.label ?? "Not confirmed")}
          </span>
        </Stat>

        {/* QC Status */}
        <Stat label="Quality Check">
          <span className="font-medium text-foreground">{order.qc_status}</span>
        </Stat>

        {/* Service Advisor */}
        <Stat label="Service Advisor">
          <Select
            value={order.service_advisor_id ?? "none"}
            disabled={!!order.is_archived || !can("ro.assign_bay")}
            onValueChange={async (v) => {
              const advisorId = v === "none" ? null : v;
              // 1. Try direct RPC first (SECURITY DEFINER, no serverless service-role secret needed)
              const { error: rpcError } = await supabase.rpc(
                "assign_advisor" as never,
                {
                  p_order: order.id!,
                  p_advisor: advisorId,
                } as never,
              );

              if (rpcError) {
                // 2. Fallback to server function
                const res = await assignAdvisor({
                  data: {
                    orderId: order.id!,
                    advisorId,
                  },
                });
                if (!res.ok) return toast.error(parseAppError(res.error).message);
              }
              qc.invalidateQueries({ queryKey: ["order", orderId] });
              qc.invalidateQueries({ queryKey: ["board"] });
              toast.success("Service advisor updated");
            }}
          >
            <SelectTrigger
              aria-label="Service advisor"
              className="h-7 w-full border-border/40 bg-card/60 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="glass-raised">
              <SelectItem value="none">Unassigned</SelectItem>
              {advisors.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.first_name} {a.last_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Stat>

        {/* Assigned Bay */}
        <Stat label="Assigned Bay">
          <Select
            value={status?.is_terminal ? "none" : (order.bay_id ?? "none")}
            disabled={
              !can("ro.assign_bay") ||
              !!order.is_archived ||
              !!status?.is_terminal ||
              (!baysEnabled && !order.bay_id)
            }
            onValueChange={async (v) => {
              const { error } = await supabase.rpc("assign_bay", {
                p_order: order.id!,
                p_bay: (v === "none" ? null : v) as string,
                p_expected_version: order.row_version!,
              });
              if (error) return toast.error(parseAppError(error).message);
              qc.invalidateQueries({ queryKey: ["order", orderId] });
            }}
          >
            <SelectTrigger
              aria-label="Assigned bay"
              className="h-7 w-full border-border/40 bg-card/60 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="glass-raised">
              <SelectItem value="none">No bay</SelectItem>
              {bays
                .filter((b) => baysEnabled || b.id === order.bay_id)
                .map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </Stat>

        {/* Assigned Technician */}
        <Stat label="Technician">
          <Select
            value={order.assigned_technician_id ?? "none"}
            disabled={!!order.is_archived || !can("ro.assign_bay")}
            onValueChange={async (v) => {
              const { error } = await supabase.rpc("assign_technician", {
                p_order: order.id!,
                p_tech: (v === "none" ? null : v) as string,
              });
              if (error) return toast.error(parseAppError(error).message);
              qc.invalidateQueries({ queryKey: ["order", orderId] });
            }}
          >
            <SelectTrigger
              aria-label="Technician"
              className="h-7 w-full border-border/40 bg-card/60 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="glass-raised">
              <SelectItem value="none">Unassigned</SelectItem>
              {techs.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.first_name} {t.last_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Stat>

        {/* Wait Type */}
        <Stat label="Visit Type">
          <span className="capitalize font-medium">{order.wait_type}</span>
        </Stat>

        {/* Key tag */}
        <Stat label="Floor Tag">
          <span className="font-mono">{order.keytag ?? "None"}</span>
        </Stat>
      </div>

      {/* ── Sub-panels Tabs ── */}
      {can("ro.reopen") && !order.is_archived && status?.status_code === "CHECKED_IN" && (
        <div className="mt-4">
          <CorrectOrderIdentity key={orderId} order={order} />
        </div>
      )}

      <Tabs
        value={resolvedTab}
        onValueChange={(value) => {
          void navigate({
            to: "/ro/$orderId",
            params: { orderId },
            search: { inspectionId, tab: value as typeof requestedTab },
            replace: true,
            resetScroll: false,
          });
        }}
        className="mt-6"
      >
        <p className="mb-1 text-xs text-muted-foreground sm:hidden">Swipe for more sections</p>
        <div className="overflow-x-auto pb-1" ref={tabStrip}>
          <TabsList className="order-tabs">
            {canInspection && (
              <TabsTrigger
                value="inspection"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Inspection
              </TabsTrigger>
            )}
            {canWork && (
              <TabsTrigger
                value="work"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <Wrench className="h-3.5 w-3.5" />
                Work & QC
              </TabsTrigger>
            )}
            {canParts && (
              <TabsTrigger
                value="parts"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <Package className="h-3.5 w-3.5" />
                Parts
              </TabsTrigger>
            )}
            {canCoordination && (
              <TabsTrigger
                value="coordination"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <Clock className="h-3.5 w-3.5" />
                Follow-ups
              </TabsTrigger>
            )}
            {canBill && (
              <TabsTrigger
                value="billing"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <Receipt className="h-3.5 w-3.5" />
                Billing
                {status?.is_terminal && invoices.isSuccess && ` · ${invoiceStatus(invoices.data)}`}
              </TabsTrigger>
            )}
            {canDocuments && (
              <TabsTrigger
                value="documents"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <FileText className="h-3.5 w-3.5" />
                Documents
              </TabsTrigger>
            )}
            {canService && (
              <TabsTrigger
                value="service"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <Car className="h-3.5 w-3.5" />
                Customer View
              </TabsTrigger>
            )}
            {canMessages && (
              <TabsTrigger
                value="messages"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Messages
              </TabsTrigger>
            )}
            {canHistory && (
              <TabsTrigger
                value="history"
                className="h-8 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              >
                <History className="h-3.5 w-3.5" />
                Audit Trail
              </TabsTrigger>
            )}
          </TabsList>
        </div>

        {canInspection && (
          <TabsContent value="inspection" className="mt-4">
            <InspectionPanel
              key={`${order.id}:${inspectionId ?? "latest"}`}
              order={order}
              initialInspectionId={inspectionId}
              onPendingChange={setPendingEdits}
            />
          </TabsContent>
        )}

        {canWork && (
          <TabsContent value="work" className="mt-4">
            <RepairWorkPanel order={order} completed={!!status?.is_terminal} />
          </TabsContent>
        )}

        {canParts && (
          <TabsContent value="parts" className="mt-4">
            <PartsPanel
              order={order}
              onResumeRepairs={
                !order.is_archived &&
                status?.status_code === "WAITING_PARTS" &&
                can("ro.transition") &&
                statuses.some((step) => step.status_code === "IN_LABOR")
                  ? () => {
                      setResumeRepairs(true);
                      setMoving(true);
                    }
                  : undefined
              }
            />
          </TabsContent>
        )}

        {canCoordination && (
          <TabsContent value="coordination" className="mt-4">
            <CoordinationPanel order={order} />
          </TabsContent>
        )}

        {canBill && (
          <TabsContent value="billing" className="mt-4">
            <BillingPanel order={order} />
          </TabsContent>
        )}

        {canDocuments && (
          <TabsContent value="documents" className="mt-4">
            <DocumentsPanel key={order.id} order={order} />
          </TabsContent>
        )}

        {canService && (
          <TabsContent value="service" className="mt-4">
            <ServicePanel key={order.id} order={order} />
          </TabsContent>
        )}

        {canMessages && (
          <TabsContent value="messages" className="mt-4">
            <MessagesPanel key={order.id} order={order} />
          </TabsContent>
        )}

        {canHistory && (
          <TabsContent value="history" className="mt-4">
            {historyResult.isError && !historyResult.data && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive"
              >
                <span>Could not load repair-order history.</span>
                <Button size="sm" variant="secondary" onClick={() => void historyResult.refetch()}>
                  Retry
                </Button>
              </div>
            )}

            <ol className="space-y-2">
              {history.map((h) => {
                const p = h.payload as Record<string, unknown>;
                const workflowLabel = workflowHistoryLabel(h.event_type, p);
                return (
                  <li
                    key={h.id}
                    className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-border/50 glass px-4 py-2.5 text-xs shadow-glass"
                  >
                    <span className="w-44 shrink-0 font-mono text-[11px] text-muted-foreground">
                      {new Date(h.created_at).toLocaleString()}
                    </span>
                    <span className="flex-1 font-medium text-foreground">
                      {h.event_type === "STATUS_TRANSITION" ? (
                        <>
                          Moved from <b className="text-primary">{statusName(p.fromStatusId)}</b> to{" "}
                          <b className="text-primary">{statusName(p.toStatusId)}</b> after{" "}
                          {formatDuration(Number(p.durationSeconds ?? 0))}
                          {p.notes ? ` — ${p.notes}` : ""}
                        </>
                      ) : workflowLabel ? (
                        workflowLabel
                      ) : h.event_type === "WORKFLOW_QC" ? (
                        <>
                          Quality check {p.passed ? "passed" : "failed"} · {String(p.note ?? "")}
                        </>
                      ) : h.event_type === "RO_IDENTITY_CORRECTED" ? (
                        <>
                          Check-in identity corrected
                          {typeof p.reason === "string" ? ` · ${p.reason}` : ""}
                        </>
                      ) : (
                        h.event_type.replace(/_/g, " ").toLowerCase()
                      )}
                    </span>
                  </li>
                );
              })}
            </ol>

            {historyResult.isLoading && <LoadingRows label="Loading activity" />}
            {!history.length && historyResult.isSuccess && (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No activity yet. Check back after the next order update.
              </p>
            )}

            {historyResult.hasNextPage && (
              <Button
                className="mt-4 rounded-xl text-xs"
                size="sm"
                variant="secondary"
                disabled={historyResult.isFetchingNextPage}
                onClick={() => void historyResult.fetchNextPage()}
              >
                {historyResult.isFetchingNextPage ? "Loading…" : "Load older activity"}
              </Button>
            )}
          </TabsContent>
        )}
      </Tabs>

      <TransitionDialog
        order={moving && !order.is_archived ? order : null}
        targetStatusCode={resumeRepairs ? "IN_LABOR" : undefined}
        onClose={() => {
          setMoving(false);
          setResumeRepairs(false);
        }}
      />
    </div>
  );
}

function workflowHistoryLabel(event: string, payload: Record<string, unknown>) {
  const state = String(payload.state ?? "");
  const action =
    event === "WORKFLOW_TASK"
      ? {
          pending: "Repair returned for rework",
          working: "Repair started or resumed",
          blocked: "Repair blocked",
          done: "Repair completed",
        }[state]
      : event === "WORKFLOW_PART_UPDATE"
        ? {
            ordered: "Part ordered",
            received: "Part received",
            backordered: "Part backordered",
            returned: "Part returned",
            cancelled: "Part request cancelled",
          }[state]
        : event === "WORKFLOW_PART_CREATE"
          ? "Part requested"
          : event === "WORKFLOW_CLOCK_START"
            ? "Labor clock started"
            : event === "WORKFLOW_CLOCK_STOP"
              ? "Labor clock stopped"
              : undefined;
  if (!action) return undefined;
  const title = typeof payload.title === "string" ? payload.title : "";
  const note = typeof payload.note === "string" ? payload.note : "";
  const count = Number(payload.laborStopped ?? 0);
  return [
    action,
    title,
    note,
    count > 0 ? `${count} labor clock${count === 1 ? "" : "s"} stopped` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border/50 glass p-3 shadow-glass flex flex-col justify-between">
      <div className="label-caps">{label}</div>
      <div className="mt-1 text-xs text-foreground flex items-center min-h-[28px]">{children}</div>
    </div>
  );
}

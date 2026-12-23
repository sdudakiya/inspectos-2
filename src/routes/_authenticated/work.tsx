import { StockPanel } from "@/components/operations/StockPanel";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  boardQuery,
  customerLabel,
  vehicleLabel,
  statusesQuery,
  fetchBoardPage,
  BOARD_PAGE_SIZE,
  type BoardOrder,
} from "@/lib/shop-data";
import { operationsQuery } from "@/lib/operations";
import { ActionButton, Field, Panel, inputClass } from "@/components/operations/ActionForm";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/work")({
  head: () => ({ meta: [{ title: "Work queues — ClaritAuto" }] }),
  component: Work,
});

function Work() {
  const { me, can } = useAuth();
  const [selectedQueue, setQueue] = useState<string | null>(null);
  const QUEUES = [
    ...(can("dvi.edit") ? [{ id: "mine", label: "My Assigned Work", icon: Wrench }] : []),
    ...(can("dvi.send")
      ? [{ id: "handoffs", label: "Inspections & Approvals", icon: CheckCircle2 }]
      : []),
    ...(can("parts.manage") ? [{ id: "parts", label: "Parts Blockers", icon: Package }] : []),
    ...(can("qc.signoff") ? [{ id: "qc", label: "QC Pending", icon: Layers }] : []),
    ...(can("messages.send")
      ? [
          { id: "followups", label: "Follow-ups", icon: Clock },
          { id: "questions", label: "Customer Inquiries", icon: MessageSquare },
        ]
      : []),
  ];
  const preferredQueue =
    me?.role === "technician" ? "mine" : me?.role === "parts_specialist" ? "parts" : "handoffs";
  const defaultQueue = QUEUES.some((q) => q.id === preferredQueue)
    ? preferredQueue
    : (QUEUES[0]?.id ?? "mine");
  const queue =
    selectedQueue && QUEUES.some((q) => q.id === selectedQueue) ? selectedQueue : defaultQueue;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");

  const orders = useQuery(boardQuery);
  const statuses = useQuery(statusesQuery);
  const tasks = useQuery(operationsQuery("work_tasks", can("dvi.edit") ? me?.shop?.id : undefined));
  const parts = useQuery(
    operationsQuery("part_requests", can("parts.manage") ? me?.shop?.id : undefined),
  );
  const followups = useQuery(
    operationsQuery("followups", can("messages.send") ? me?.shop?.id : undefined),
  );
  const conversations = useQuery(
    operationsQuery("service_conversations", can("messages.send") ? me?.shop?.id : undefined),
  );
  const drafts = useQuery(
    operationsQuery(
      "dvi_inspections",
      can("dvi.send") || can("dvi.edit") ? me?.shop?.id : undefined,
    ),
  );

  const historical = useQuery({
    queryKey: ["board", "followup-records"],
    enabled: ["followups", "questions"].includes(queue) && can("messages.send"),
    queryFn: async () => {
      const items: BoardOrder[] = [];
      for (let page = 0; ; page++) {
        const result = await fetchBoardPage(page, { scope: "all" });
        items.push(...result.items);
        if (items.length >= result.total || result.items.length < BOARD_PAGE_SIZE) return items;
      }
    },
  });

  const qs = [
    orders,
    statuses,
    ...(can("dvi.edit") ? [tasks] : []),
    ...(can("parts.manage") ? [parts] : []),
    ...(can("dvi.send") || can("dvi.edit") ? [drafts] : []),
    ...(["followups", "questions"].includes(queue) ? [historical] : []),
    ...(can("messages.send") ? [followups, conversations] : []),
  ];

  const active =
    orders.data?.filter(
      (o) => !statuses.data?.find((s) => s.id === o.current_status_id)?.is_terminal,
    ) ?? [];

  const latest = (id: string) =>
    drafts.data?.filter((d) => d.repair_order_id === id).sort((a, b) => b.version - a.version)[0];

  const openParts = (id: string) =>
    parts.data?.filter(
      (p) => p.repair_order_id === id && !["received", "returned", "cancelled"].includes(p.state),
    ) ?? [];

  const waiting = (id: string) =>
    followups.data?.filter((f) => f.repair_order_id === id && !f.completed_at) ?? [];

  const lastQuestion = (id: string) =>
    conversations.data
      ?.filter((m) => m.repair_order_id === id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

  const queueItems = (queue: string) =>
    (["followups", "questions"].includes(queue) ? (historical.data ?? []) : active).filter((o) =>
      queue === "mine"
        ? o.assigned_technician_id === me?.userId
        : queue === "parts"
          ? openParts(o.id!).length > 0
          : queue === "qc"
            ? statuses.data?.find((s) => s.id === o.current_status_id)?.status_code ===
              "QUALITY_CONTROL"
            : queue === "followups"
              ? waiting(o.id!).length > 0
              : queue === "questions"
                ? !!lastQuestion(o.id!) && lastQuestion(o.id!)?.direction !== "shop"
                : (!!latest(o.id!)?.submitted_at && !latest(o.id!)?.sent_at) ||
                  (!!latest(o.id!)?.customer_authorized_at &&
                    !latest(o.id!)?.advisor_acknowledged_at),
    );

  const visible = queueItems(queue);
  const pending = qs.some((q) => q.isPending && q.fetchStatus !== "idle");
  const ready = !pending && !qs.some((q) => q.isError);
  return (
    <div className="work-page page max-w-5xl space-y-6 animate-fade-in">
      {/* ── Page Header ── */}
      <div>
        <h1>Work queue</h1>
      </div>

      {/* ── Queue Selection (Segmented Pills) ── */}
      <div className="queue-chooser">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {QUEUES.map((q) => {
            const active = queue === q.id;
            const Icon = q.icon;
            // Historical records are only fetched when a history-backed queue is open.
            const showCount = ready && (!["followups", "questions"].includes(q.id) || active);
            return (
              <button
                key={q.id}
                aria-label={q.label}
                aria-describedby={showCount ? "count-" + q.id : undefined}
                onClick={() => setQueue(q.id)}
                aria-pressed={active}
                className={cn(
                  "flex text-left min-h-14 items-center gap-2 rounded-xl px-3 py-2 text-[13px] leading-tight font-semibold transition-all active:scale-95 [&_svg]:shrink-0",
                  active
                    ? "bg-foreground text-background"
                    : "text-muted-foreground bg-card hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="flex-1">{q.label}</span>
                {showCount && (
                  <span id={"count-" + q.id} className="queue-count">
                    {active ? visible.length : queueItems(q.id).length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Error Banner ── */}
      {qs.some((q) => q.isError) && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <span>Some queue items could not be refreshed.</span>
          <button
            className="flex items-center gap-1 rounded-lg border border-destructive/30 px-2 py-1 font-semibold hover:bg-destructive/20"
            onClick={() => qs.forEach((q) => void q.refetch())}
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        </div>
      )}

      {/* ── Queue Content ── */}
      {pending ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
      ) : (
        <div key={queue} className="scene-in space-y-3">
          <div
            role="status"
            className="flex items-center justify-between text-xs text-muted-foreground px-1"
          >
            <span>
              {visible.length} repair order{visible.length === 1 ? "" : "s"} in queue
            </span>
          </div>

          <div className="space-y-2.5">
            {visible.map((o) => {
              const d = latest(o.id!);
              const work =
                tasks.data?.filter((t) => t.repair_order_id === o.id && t.state !== "superseded") ??
                [];
              const doneCount = work.filter((t) => t.state === "done").length;
              const openP = openParts(o.id!).length;
              const status = statuses.data?.find((s) => s.id === o.current_status_id);
              const needsInspection =
                queue === "mine" &&
                (status?.status_code === "CHECKED_IN" ||
                  status?.status_code === "DVI_INSPECTION") &&
                (!d?.advisor_acknowledged_at || !work.length);

              return (
                <article
                  key={o.id}
                  className="group flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5 ticket transition-all hover:border-primary/40"
                >
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-primary">
                        RO #{o.ro_number}
                      </span>
                      <span className="font-semibold text-sm text-foreground">
                        {customerLabel(o)}
                      </span>
                      {o.license_plate && <span className="plate">{o.license_plate}</span>}
                    </div>

                    <p className="text-xs text-muted-foreground font-medium">{vehicleLabel(o)}</p>

                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span className="rounded-md bg-accent/60 px-2 py-0.5 text-[11px] font-semibold text-foreground">
                        {status?.label ?? "—"}
                      </span>

                      {work.length > 0 && (
                        <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          {doneCount}/{work.length} tasks done
                        </span>
                      )}

                      {openP > 0 && (
                        <span className="rounded-md bg-warning/15 text-warning border border-warning/30 px-2 py-0.5 text-[11px] font-medium">
                          {openP} parts pending
                        </span>
                      )}

                      {d?.submitted_at && !d.sent_at && (
                        <span className="rounded-md bg-secondary/15 text-secondary border border-secondary/30 px-2 py-0.5 text-[11px] font-medium">
                          Inspection v{d.version} ready for review
                        </span>
                      )}

                      {d?.customer_authorized_at && !d.advisor_acknowledged_at && (
                        <span className="rounded-md bg-success/15 text-success border border-success/30 px-2 py-0.5 text-[11px] font-medium">
                          Decisions ready to acknowledge
                        </span>
                      )}
                    </div>

                    {queue === "questions" && lastQuestion(o.id!)?.body && (
                      <p className="mt-2 text-xs italic text-muted-foreground bg-card/60 p-2 rounded-lg border border-border/30">
                        "{lastQuestion(o.id!)?.body}"
                      </p>
                    )}

                    {waiting(o.id!).map((f) => (
                      <p key={f.id} className="mt-1 text-xs text-warning flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        <span>
                          {new Date(f.due_at) < new Date() ? "Overdue" : "Due"}: {f.title}
                        </span>
                      </p>
                    ))}
                  </div>

                  <div className="shrink-0 pt-2 sm:pt-0">
                    <Link
                      to="/ro/$orderId"
                      params={{ orderId: o.id! }}
                      search={{
                        tab:
                          queue === "parts"
                            ? "parts"
                            : queue === "qc" || (queue === "mine" && !needsInspection)
                              ? "work"
                              : queue === "followups" || queue === "questions"
                                ? "coordination"
                                : "inspection",
                      }}
                      className="inline-flex h-9 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-card border border-border/60 px-4 text-xs font-semibold text-foreground transition-all hover:bg-primary hover:text-primary-foreground hover:border-primary shadow-xs"
                    >
                      <span>
                        {queue === "parts"
                          ? "Open parts"
                          : queue === "qc"
                            ? "Open QC"
                            : queue === "followups" || queue === "questions"
                              ? "Open follow-up"
                              : queue === "mine" && !needsInspection
                                ? "Open repair work"
                                : "Open inspection"}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>

          {!visible.length && !qs.some((q) => q.isError) && (
            <div className="rounded-2xl border border-dashed border-border/60 glass p-10 text-center text-xs text-muted-foreground">
              No pending orders in this queue.
            </div>
          )}
        </div>
      )}

      {/* ── Parts Stock & Supplier Section ── */}
      {can("parts.manage") && <StockPanel />}

      {can("parts.manage") && (
        <Panel
          title="Add Parts Supplier"
          description="Register local parts vendors and suppliers for expedited fulfillment."
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Supplier Name">
              <input
                className={inputClass}
                placeholder="e.g. Acme Auto Parts"
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Contact Phone">
              <input
                className={inputClass}
                placeholder="+1 555-0199"
                value={phone}
                maxLength={30}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
          </div>
          <ActionButton
            action="vendor"
            data={{ name, phone }}
            disabled={!name.trim()}
            onDone={() => {
              setName("");
              setPhone("");
            }}
          >
            Register Supplier
          </ActionButton>
        </Panel>
      )}
    </div>
  );
}

import { privatePageHead } from "@/lib/page-head";
import { StockPanel } from "@/components/operations/StockPanel";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { customerLabel, vehicleLabel, type BoardOrder } from "@/lib/shop-data";
import { supabase } from "@/integrations/supabase/client";
import { useRuntime } from "@/lib/admin";
import { ActionButton, Field, Panel, inputClass } from "@/components/operations/ActionForm";
import { LoadingRows } from "@/components/ui/skeleton";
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
  head: () =>
    privatePageHead(
      "Work queues — ClaritAuto",
      "View pending repairs, approvals and workshop handovers.",
    ),
  component: Work,
});

type QueueOrder = BoardOrder & {
  tasks: number;
  finished: number;
  open_parts: number;
  status_label: string;
  blocked?: number;
  question?: string;
  waiting?: { id: string; due_at: string; title: string }[];
  version?: number;
  submitted_at?: string;
  sent_at?: string;
  customer_authorized_at?: string;
  advisor_acknowledged_at?: string;
};
type QueuePage = { counts: Record<string, number>; items: QueueOrder[] };
function Work() {
  const features = useRuntime().data?.features;
  const [page, setPage] = useState(0);
  const { me, can } = useAuth();
  const [selectedQueue, setQueue] = useState<string | null>(null);
  const QUEUES = [
    ...(can("repair.perform") ? [{ id: "mine", label: "My Assigned Work", icon: Wrench }] : []),
    ...(can("dvi.send") || can("dvi.edit")
      ? [{ id: "handoffs", label: "Inspections & Approvals", icon: CheckCircle2 }]
      : []),
    ...(can("parts.manage") ? [{ id: "parts", label: "Parts Blockers", icon: Package }] : []),
    ...(can("qc.signoff")
      ? [
          { id: "qc", label: "QC Pending", icon: Layers },
          { id: "recheck", label: "Failed checks", icon: RefreshCw },
        ]
      : []),
    ...(can("ro.create") ? [{ id: "pickup", label: "Handovers", icon: Clock }] : []),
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

  const result = useQuery({
    queryKey: ["operations", "queue", me?.shop?.id, me?.userId, queue, page],
    enabled: !!me?.shop?.id && QUEUES.length > 0,
    refetchInterval: 30000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("work_queue_page", {
        p_queue: queue,
        p_page: page,
      });
      if (error) throw error;
      return data as unknown as QueuePage;
    },
  });
  const visible = result.data?.items ?? [];
  const counts = result.data?.counts ?? {};
  const total = counts[queue] ?? 0;
  const pending = result.isPending && result.fetchStatus !== "idle";
  const ready = !!result.data && !result.isError;
  const headline =
    me?.role === "technician"
      ? "My repairs"
      : me?.role === "advisor"
        ? "Service desk"
        : me?.role === "quality_analyst"
          ? "Quality checks"
          : me?.role === "parts_specialist"
            ? "Parts desk"
            : "Work queue";
  return (
    <div className="work-page page max-w-5xl space-y-6 animate-fade-in">
      {/* ── Page Header ── */}
      <div>
        <h1>{headline}</h1>
        {me?.role === "advisor" && can("ro.create") && (
          <Link
            className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary"
            to="/schedule"
          >
            <Clock size={16} /> Today's arrivals and check-ins <ArrowRight size={16} />
          </Link>
        )}
        {me?.role === "technician" && (
          <p className="mt-2 text-sm text-muted-foreground">
            Assigned vehicles, approved repairs and rework
          </p>
        )}
      </div>

      {/* ── Queue Selection (Segmented Pills) ── */}
      <div className="queue-chooser">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {QUEUES.map((q) => {
            const active = queue === q.id;
            const Icon = q.icon;
            const showCount = ready;
            return (
              <button
                key={q.id}
                aria-label={q.label}
                aria-describedby={showCount ? "count-" + q.id : undefined}
                onClick={() => {
                  setPage(0);
                  setQueue(q.id);
                }}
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
                <span
                  id={"count-" + q.id}
                  className={cn("queue-count", !showCount && "invisible")}
                  aria-hidden={!showCount}
                >
                  {showCount ? (counts[q.id] ?? 0) : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Error Banner ── */}
      {result.isError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <span>Some queue items could not be refreshed.</span>
          <button
            className="flex items-center gap-1 rounded-lg border border-destructive/30 px-2 py-1 font-semibold hover:bg-destructive/20"
            onClick={() => void result.refetch()}
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        </div>
      )}

      {/* ── Queue Content ── */}
      {pending ? (
        <LoadingRows label="Loading work queue" count={3} variant="vehicle" />
      ) : (
        <div key={queue} className="scene-in space-y-3">
          <div
            role="status"
            className="flex items-center justify-between text-xs text-muted-foreground px-1"
          >
            <span>
              {total} repair order{total === 1 ? "" : "s"} in queue
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {visible.map((o) => {
              const d = o;
              const doneCount = o.finished;
              const openP = o.open_parts;
              const quality = queue === "qc" || queue === "recheck";
              const waitingOnAdvisor = !o.advisor_acknowledged_at;
              return (
                <article
                  key={o.id}
                  className="group flex flex-col justify-between gap-3.5 ticket transition-all hover:border-primary/40"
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
                        {o.is_collected ? "Vehicle collected" : o.status_label}
                      </span>

                      {o.tasks > 0 && (
                        <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          {doneCount}/{o.tasks} tasks done
                        </span>
                      )}

                      {openP > 0 && (
                        <span className="rounded-md bg-warning/15 text-warning border border-warning/30 px-2 py-0.5 text-[11px] font-medium">
                          {openP} parts pending
                        </span>
                      )}

                      {queue === "mine" && (
                        <span className="text-xs font-semibold">
                          {o.qc_status === "failed"
                            ? o.blocked
                              ? "Rework blocked · Review QC notes"
                              : "Rework · Review QC notes"
                            : waitingOnAdvisor
                              ? "Awaiting advisor clearance"
                              : !o.tasks
                                ? "No repairs authorized"
                                : o.blocked
                                  ? `${o.blocked} blocked ${o.blocked === 1 ? "repair" : "repairs"}`
                                  : o.tasks === doneCount
                                    ? "Repairs complete"
                                    : "Approved for repair"}
                        </span>
                      )}
                      {queue === "handoffs" && !d.submitted_at && (
                        <span className="text-xs font-semibold">
                          {d.version ? "Finish inspection" : "Start inspection"}
                        </span>
                      )}
                      {queue === "handoffs" && d.sent_at && !d.customer_authorized_at && (
                        <span className="text-xs font-semibold">Awaiting customer decision</span>
                      )}
                      {queue === "handoffs" && d?.submitted_at && !d.sent_at && (
                        <span className="rounded-md bg-secondary/15 text-foreground border border-secondary/30 px-2 py-0.5 text-[11px] font-medium">
                          Inspection v{d.version} ready for review
                        </span>
                      )}

                      {queue === "handoffs" &&
                        d?.customer_authorized_at &&
                        !d.advisor_acknowledged_at && (
                          <span className="rounded-md bg-success/15 text-success border border-success/30 px-2 py-0.5 text-[11px] font-medium">
                            Decisions ready to acknowledge
                          </span>
                        )}
                    </div>

                    {queue === "questions" && o.question && (
                      <p className="mt-2 text-xs italic text-muted-foreground bg-card/60 p-2 rounded-lg border border-border/30">
                        "{o.question}"
                      </p>
                    )}

                    {(o.waiting ?? []).map((f) => (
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
                            : quality || queue === "mine"
                              ? "work"
                              : queue === "pickup"
                                ? "billing"
                                : queue === "followups" || queue === "questions"
                                  ? "coordination"
                                  : "inspection",
                      }}
                      className="inline-flex min-h-11 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-card border border-border/60 px-4 text-xs font-semibold text-foreground transition-all hover:bg-primary hover:text-primary-foreground hover:border-primary shadow-xs"
                    >
                      <span>
                        {queue === "parts"
                          ? "Open parts"
                          : queue === "pickup"
                            ? "View invoice"
                            : quality
                              ? "Open QC"
                              : queue === "followups" || queue === "questions"
                                ? queue === "questions"
                                  ? "Reply to customer"
                                  : "Open follow-up"
                                : queue === "mine"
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

          {(page > 0 || total > 25) && (
            <div className="flex items-center justify-between text-sm">
              <button className="min-h-11" disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <span>
                Page {page + 1} of {Math.max(1, Math.ceil(total / 25))}
              </span>
              <button
                className="min-h-11"
                disabled={(page + 1) * 25 >= total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          )}
          {queue === "pickup" && (
            <Link
              to="/schedule"
              className="inline-flex min-h-11 items-center text-sm font-semibold text-primary"
            >
              Manage pickup appointments →
            </Link>
          )}
          {!visible.length && !result.isError && (
            <div className="rounded-2xl border border-dashed border-border/60 glass p-10 text-center text-xs text-muted-foreground">
              No pending orders in this queue. Check another queue or return when new work is
              assigned.
            </div>
          )}
        </div>
      )}

      {/* ── Parts Stock & Supplier Section ── */}
      {queue === "parts" && features?.parts !== false && can("parts.manage") && <StockPanel />}

      {queue === "parts" && features?.parts !== false && can("parts.manage") && (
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

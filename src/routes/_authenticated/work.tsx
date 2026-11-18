import { StockPanel } from "@/components/operations/StockPanel";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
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

export const Route = createFileRoute("/_authenticated/work")({
  head: () => ({ meta: [{ title: "Work queues — ClaritAuto" }] }),
  component: Work,
});
function Work() {
  const { me, can } = useAuth();
  const [selectedQueue, setQueue] = useState<string | null>(null);
  const queue =
    selectedQueue ??
    (me?.role === "technician" ? "mine" : me?.role === "parts_specialist" ? "parts" : "handoffs");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const orders = useQuery(boardQuery);
  const statuses = useQuery(statusesQuery);
  const tasks = useQuery(operationsQuery("work_tasks", me?.shop?.id));
  const parts = useQuery(operationsQuery("part_requests", me?.shop?.id));
  const followups = useQuery(
    operationsQuery("followups", can("messages.send") ? me?.shop?.id : undefined),
  );
  const conversations = useQuery(
    operationsQuery("service_conversations", can("messages.send") ? me?.shop?.id : undefined),
  );
  const drafts = useQuery(operationsQuery("dvi_inspections", me?.shop?.id));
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
    tasks,
    parts,
    drafts,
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
  const visible = (
    ["followups", "questions"].includes(queue) ? (historical.data ?? []) : active
  ).filter((o) =>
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
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-5">
      <div>
        <p className="label-caps text-primary">Workshop operations</p>
        <h1 className="mt-1 text-3xl font-bold">Work queues</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Every handoff has a next action. Open a service record to update work, parts, QC or
          follow-ups.
        </p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Work queue">
        {[
          { id: "mine", label: "My assigned work" },
          { id: "handoffs", label: "Inspection & approvals" },
          { id: "parts", label: "Parts blockers" },
          { id: "qc", label: "QC pending" },
          ...(can("messages.send")
            ? [
                { id: "followups", label: "Follow-ups" },
                { id: "questions", label: "Questions & feedback" },
              ]
            : []),
        ].map((q) => (
          <button
            key={q.id}
            className={`rounded-md border px-4 py-2 text-sm ${queue === q.id ? "bg-primary text-primary-foreground" : "bg-card"}`}
            onClick={() => setQueue(q.id)}
            aria-pressed={queue === q.id}
          >
            {q.label}
          </button>
        ))}
      </div>
      {qs.some((q) => q.isError) && (
        <p role="alert" className="rounded border border-destructive p-3 text-sm">
          Some queue data could not be loaded.{" "}
          <button className="underline" onClick={() => qs.forEach((q) => void q.refetch())}>
            Retry
          </button>
        </p>
      )}
      {qs.some((q) => q.isPending && q.fetchStatus !== "idle") ? (
        <p>Loading work…</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {visible.length} service records in this queue
          </p>
          <ul className="divide-y rounded-lg border bg-card">
            {visible.map((o) => {
              const d = latest(o.id!);
              const work =
                tasks.data?.filter((t) => t.repair_order_id === o.id && t.state !== "superseded") ??
                [];
              return (
                <li key={o.id} className="grid gap-3 p-4 sm:grid-cols-[1fr_auto]">
                  <div>
                    <Link
                      to="/ro/$orderId"
                      params={{ orderId: o.id! }}
                      className="font-bold text-primary"
                    >
                      RO #{o.ro_number} · {customerLabel(o)}
                    </Link>
                    <p className="text-sm">{vehicleLabel(o)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {statuses.data?.find((s) => s.id === o.current_status_id)?.label} ·{" "}
                      {work.filter((t) => t.state === "done").length}/{work.length} repair tasks
                      complete · {openParts(o.id!).length} open parts
                    </p>
                    {d?.submitted_at && !d.sent_at && (
                      <p className="mt-1 text-sm">
                        Inspection version {d.version} ready for advisor review
                      </p>
                    )}
                    {d?.customer_authorized_at && !d.advisor_acknowledged_at && (
                      <p className="mt-1 text-sm">
                        Customer decisions await advisor acknowledgment
                      </p>
                    )}
                    {queue === "questions" && (
                      <p className="mt-2 text-sm">{lastQuestion(o.id!)?.body}</p>
                    )}
                    {waiting(o.id!).map((f) => (
                      <p key={f.id} className="mt-1 text-sm">
                        {new Date(f.due_at) < new Date() ? "Overdue" : "Due"}{" "}
                        {new Date(f.due_at).toLocaleString()} · {f.title}
                      </p>
                    ))}
                  </div>
                  <Link
                    to="/ro/$orderId"
                    params={{ orderId: o.id! }}
                    className="self-center text-sm font-medium underline"
                  >
                    Open service record
                  </Link>
                </li>
              );
            })}
          </ul>
          {!visible.length && !qs.some((q) => q.isError) && (
            <p className="rounded border border-dashed p-8 text-center text-sm text-muted-foreground">
              No work waiting in this queue.
            </p>
          )}
        </>
      )}
      {can("parts.manage") && <StockPanel />}
      {can("parts.manage") && (
        <Panel
          title="Add a parts supplier"
          description="Parts specialists can manage suppliers here without access to shop configuration."
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Supplier name">
              <input
                className={inputClass}
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Phone">
              <input
                className={inputClass}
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
            Add supplier
          </ActionButton>
        </Panel>
      )}
    </div>
  );
}

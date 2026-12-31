import { LoadingRows } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { useRuntime } from "@/lib/admin";
import { useNow, formatDuration } from "@/lib/time";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery, taskStateLabel } from "@/lib/operations";
import type { BoardOrder } from "@/lib/shop-data";
import { ActionButton, Field, Panel, inputClass } from "./ActionForm";

function laborDuration(start: string, stop: string) {
  const minutes = Math.ceil((Date.parse(stop) - Date.parse(start)) / 60000);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export function RepairWorkPanel({
  order,
  completed = false,
}: {
  order: BoardOrder;
  completed?: boolean;
}) {
  const { me, can } = useAuth();
  const tasks = useQuery(operationsQuery("work_tasks", me?.shop?.id, order.id!));
  const features = useRuntime().data?.features;
  const now = useNow();
  const inspections = useQuery({
    queryKey: ["operations", "repair-context", order.id, order.row_version],
    enabled: !!order.id,
    refetchInterval: 30000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("repair_context", { p_order: order.id! });
      if (error) throw error;
      return data as unknown as {
        failure?: string;
        failedAt?: string;
        approved: string[];
        sent?: string;
        authorized?: string;
        acknowledged?: string;
      };
    },
  });
  const labor = useQuery(operationsQuery("labor_entries", me?.shop?.id, order.id!));
  const [laborNote, setLaborNote] = useState("");
  const [note, setNote] = useState("");
  const [roadTest, setRoadTest] = useState(false);
  const [repairCheck, setRepairCheck] = useState(false);
  const [passed, setPassed] = useState(true);
  const closed = completed || !!order.is_archived;
  const editable =
    !closed &&
    can("repair.perform") &&
    (can("ro.assign_bay") || order.assigned_technician_id === me?.userId);
  const running = labor.data?.find((entry) => entry.user_id === me?.userId && !entry.stopped_at);
  const inspection = inspections.data;
  const approved = new Set(inspection?.approved ?? []);
  const current =
    tasks.data?.filter(
      (t) => t.state !== "superseded" && !!t.dvi_item_id && approved.has(t.dvi_item_id),
    ) ?? [];
  const earlier = tasks.data?.filter((t) => !current.includes(t)) ?? [];
  const canStart = !!inspection?.authorized && !!inspection.acknowledged && !!current.length;
  const hasActiveRepair = current.some((task) => task.state === "working");
  const waitingOnRepairs =
    current.some((task) => task.state !== "done") || labor.data?.some((entry) => !entry.stopped_at);
  const needsRework =
    order.qc_status === "failed" &&
    !!current.length &&
    !current.some(
      (t) =>
        t.completed_at &&
        inspection?.failedAt &&
        Date.parse(t.completed_at) > Date.parse(inspection.failedAt),
    );
  if (tasks.isError || labor.isError || inspections.isError)
    return (
      <p role="alert">
        Could not load repair work.{" "}
        <button
          className="underline"
          onClick={() => {
            void tasks.refetch();
            void labor.refetch();
            void inspections.refetch();
          }}
        >
          Retry
        </button>
      </p>
    );
  return (
    <div className="space-y-6">
      {order.qc_status === "failed" && (
        <section
          className="rounded-2xl border border-destructive/40 bg-destructive/5 p-4"
          role="alert"
        >
          <h3 className="font-semibold">Quality check failed</h3>
          <p className="mt-1 text-sm">
            {inspection?.failure || "Review the failed check with the quality analyst."}
          </p>
          {inspection?.failedAt && (
            <time className="text-xs">{new Date(inspection.failedAt).toLocaleString()}</time>
          )}
          <p className="mt-2 text-sm">
            {needsRework
              ? "The assigned technician must return the affected repair for rework, then complete it."
              : "A fresh quality check is required before handover."}
          </p>
        </section>
      )}
      <Panel
        title="Approved repair work"
        description="Only customer-approved recommendations create work items. A revised estimate requires fresh customer decisions and advisor acknowledgment."
      >
        {tasks.isPending || inspections.isPending ? (
          <LoadingRows label="Loading repair tasks" count={1} variant="row" />
        ) : !current.length ? (
          <p className="flex min-h-12 items-center text-sm text-muted-foreground">
            No approved repair tasks yet. Review the estimate decisions in Inspection.
          </p>
        ) : (
          current.map((task) => (
            <Task
              key={task.id}
              task={task}
              orderId={order.id!}
              editable={editable && canStart}
              awaitingAdvisor={!!inspection?.authorized && !inspection.acknowledged}
            />
          ))
        )}
        {!!earlier.length && (
          <details>
            <summary className="cursor-pointer py-3 text-sm font-semibold">
              Earlier estimates · {earlier.length} repairs
            </summary>
            {earlier.map((task) => (
              <Task key={task.id} task={task} orderId={order.id!} editable={false} />
            ))}
          </details>
        )}
        {closed && (
          <p role="status" className="text-sm text-muted-foreground">
            {order.is_archived
              ? "This order is archived."
              : "Reopen this completed order before recording more work."}{" "}
            Quality control: {order.qc_status}.
          </p>
        )}
        {!closed && !editable && !running && can("repair.perform") && (
          <p className="text-sm text-muted-foreground">
            Ask an advisor to assign this vehicle to you before recording work.
          </p>
        )}
      </Panel>
      {(can("repair.perform") || running) && (
        <Panel
          title="Labor clock"
          description="Start a repair before clocking in. The clock stops when the last active repair is blocked or finished."
        >
          {((editable && features?.labor !== false) || running) && (
            <div className="flex flex-wrap items-center gap-3">
              <ActionButton
                primary
                action={running ? "clock_stop" : "clock_start"}
                orderId={order.id}
                data={{ note: laborNote }}
                disabled={!running && (!canStart || !hasActiveRepair)}
              >
                {running ? "Stop labor clock" : "Start labor clock"}
              </ActionButton>
              {running && (
                <span className="text-sm">
                  {formatDuration((now - Date.parse(running.started_at)) / 1000)} · Running since{" "}
                  {new Date(running.started_at).toLocaleTimeString()}
                </span>
              )}
            </div>
          )}
          {((editable && features?.labor !== false) || running) && (
            <Field label="Labor note / pause reason">
              <input
                className={inputClass}
                value={laborNote}
                maxLength={1000}
                onChange={(e) => setLaborNote(e.target.value)}
              />
            </Field>
          )}
          {labor.isLoading ? (
            <LoadingRows label="Loading labor entries" count={1} />
          ) : !labor.data?.length ? (
            <p className="flex min-h-12 items-center text-sm text-muted-foreground">
              No labor recorded.{" "}
              {editable && features?.labor !== false
                ? "Start the clock when repair work begins."
                : "Check back after the technician logs time."}
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {labor.data?.map((entry) => (
                <li key={entry.id}>
                  {new Date(entry.started_at).toLocaleString()} ·{" "}
                  {entry.stopped_at ? laborDuration(entry.started_at, entry.stopped_at) : "Running"}
                  {entry.note && ` · ${entry.note}`}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
      {editable && !canStart && !running && !inspections.isPending && !tasks.isPending && (
        <p className="text-sm text-muted-foreground">
          {!inspection?.sent
            ? "Waiting for the service advisor to inspect the vehicle and publish the estimate."
            : !inspection.authorized
              ? "Waiting for the customer to respond to the estimate."
              : !inspection.acknowledged
                ? "Ask the service advisor to acknowledge the customer decisions before starting labor."
                : "The current estimate has no approved repair work."}
        </p>
      )}
      {!closed && can("qc.signoff") && (
        <Panel
          className="quality-check"
          title="Quality control"
          description={`Current outcome: ${order.qc_status}. A pass requires both checks. To report a failure, describe what failed or could not be verified.`}
        >
          <div className="flex items-center gap-3 text-sm font-semibold" role="status">
            <div className="progress-track flex-1" aria-hidden="true">
              <span
                style={{ transform: `scaleX(${(Number(roadTest) + Number(repairCheck)) / 2})` }}
              />
            </div>
            {Number(roadTest) + Number(repairCheck)} of 2 verified
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={repairCheck}
              onChange={(e) => setRepairCheck(e.target.checked)}
            />{" "}
            Approved repairs verified
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={roadTest}
              onChange={(e) => setRoadTest(e.target.checked)}
            />{" "}
            Road test / operational checks completed
          </label>
          {waitingOnRepairs && (
            <p className="text-sm text-warning">
              Finish approved repairs and stop all running labor clocks before passing QC.
            </p>
          )}
          <Field label="Outcome">
            <select
              className={inputClass}
              value={String(passed)}
              onChange={(e) => setPassed(e.target.value === "true")}
            >
              <option value="true">Pass</option>
              <option value="false">Fail — record outcome</option>
            </select>
          </Field>
          <Field label="QC findings (at least 3 characters)">
            <textarea
              className={inputClass}
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <ActionButton
            action="qc"
            orderId={order.id}
            data={{
              roadTest,
              repairCheck,
              passed,
              note,
              expectedVersion: order.row_version ?? undefined,
            }}
            onDone={() => {
              setRoadTest(false);
              setRepairCheck(false);
              setPassed(true);
              setNote("");
            }}
            disabled={
              inspections.isPending ||
              tasks.isPending ||
              labor.isPending ||
              (passed && (needsRework || waitingOnRepairs || !roadTest || !repairCheck)) ||
              note.trim().length < 3
            }
          >
            Record QC outcome
          </ActionButton>
        </Panel>
      )}
    </div>
  );
}
function Task({
  task,
  orderId,
  editable,
  awaitingAdvisor = false,
}: {
  task: import("@/lib/operations").Row<"work_tasks">;
  orderId: string;
  editable: boolean;
  awaitingAdvisor?: boolean;
}) {
  const [note, setNote] = useState(task.blocker ?? "");
  return (
    <article className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>{task.title}</strong>
        <span key={task.state} className="amount-change text-sm text-muted-foreground">
          {awaitingAdvisor ? "Awaiting advisor acknowledgment" : taskStateLabel[task.state]}
        </span>
      </div>
      {task.completed_at && (
        <p className="text-xs text-muted-foreground">
          Completed {new Date(task.completed_at).toLocaleString()}
        </p>
      )}
      {editable && task.state === "done" && (
        <ActionButton
          action="task"
          orderId={orderId}
          data={{ id: task.id, state: "pending", note: "Returned for repair verification" }}
        >
          Return for rework
        </ActionButton>
      )}
      {editable && !["done", "superseded"].includes(task.state) && (
        <>
          <Field label="Blocker / work note">
            <input
              className={inputClass}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {["working", "blocked", "done"]
              .filter((state) => state !== task.state)
              .map((state) => (
                <ActionButton
                  primary={state === "working"}
                  key={state}
                  action="task"
                  orderId={orderId}
                  data={{ id: task.id, state, note }}
                  disabled={state === "blocked" && note.trim().length < 3}
                >
                  {state === "working"
                    ? "Start / resume"
                    : state === "blocked"
                      ? "Mark blocked"
                      : "Complete repair"}
                </ActionButton>
              ))}
          </div>
        </>
      )}
      {task.blocker && <p className="text-sm">{task.blocker}</p>}
    </article>
  );
}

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
  const inspections = useQuery(operationsQuery("dvi_inspections", me?.shop?.id, order.id!));
  const labor = useQuery(operationsQuery("labor_entries", me?.shop?.id, order.id!));
  const [laborNote, setLaborNote] = useState("");
  const [note, setNote] = useState("");
  const [roadTest, setRoadTest] = useState(false);
  const [repairCheck, setRepairCheck] = useState(false);
  const [passed, setPassed] = useState(true);
  const closed = completed || !!order.is_archived;
  const editable =
    !closed &&
    can("dvi.edit") &&
    (can("ro.assign_bay") || order.assigned_technician_id === me?.userId);
  const running = labor.data?.find((entry) => entry.user_id === me?.userId && !entry.stopped_at);
  const inspection = inspections.data?.reduce<
    NonNullable<typeof inspections.data>[number] | undefined
  >(
    (latest, candidate) => (!latest || candidate.version > latest.version ? candidate : latest),
    undefined,
  );
  const canStart =
    !tasks.isPending &&
    !inspections.isPending &&
    !!inspection?.advisor_acknowledged_at &&
    !!tasks.data?.some((task) => task.state !== "superseded");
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
      <Panel
        title="Approved repair work"
        description="Only customer-approved recommendations create work items. A revised estimate requires fresh customer decisions and advisor acknowledgment."
      >
        {tasks.isPending ? (
          <p>Loading work…</p>
        ) : !tasks.data?.length ? (
          <p className="text-sm text-muted-foreground">
            No approved repair tasks yet. Review the estimate decisions in Inspection.
          </p>
        ) : (
          tasks.data.map((task) => (
            <Task key={task.id} task={task} orderId={order.id!} editable={editable} />
          ))
        )}
        {closed && (
          <p role="status" className="text-sm text-muted-foreground">
            {order.is_archived
              ? "This order is archived."
              : "Reopen this completed order before recording more work."}{" "}
            Quality control: {order.qc_status}.
          </p>
        )}
        {!closed && !editable && !running && can("dvi.edit") && (
          <p className="text-sm text-muted-foreground">
            Ask an advisor to assign this vehicle to you before recording work.
          </p>
        )}
      </Panel>
      {can("dvi.edit") && (
        <Panel
          title="Labor clock"
          description="Record actual repair time. Stop the clock before QC or switching branches."
        >
          {(editable || running) && (
            <div className="flex flex-wrap items-center gap-3">
              <ActionButton
                primary
                action={running ? "clock_stop" : "clock_start"}
                orderId={order.id}
                data={{ note: laborNote }}
                disabled={!running && !canStart}
              >
                {running ? "Stop labor clock" : "Start labor clock"}
              </ActionButton>
              {running && (
                <span className="text-sm">
                  Running since {new Date(running.started_at).toLocaleTimeString()}
                </span>
              )}
            </div>
          )}
          {(editable || running) && (
            <Field label="Labor note / pause reason">
              <input
                className={inputClass}
                value={laborNote}
                maxLength={1000}
                onChange={(e) => setLaborNote(e.target.value)}
              />
            </Field>
          )}
          <ul className="space-y-2 text-sm">
            {labor.data?.map((entry) => (
              <li key={entry.id}>
                {new Date(entry.started_at).toLocaleString()} ·{" "}
                {entry.stopped_at ? laborDuration(entry.started_at, entry.stopped_at) : "Running"}
                {entry.note && ` · ${entry.note}`}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {editable && !canStart && !running && !inspections.isPending && !tasks.isPending && (
        <p className="text-sm text-muted-foreground">
          {!inspection?.sent_at
            ? "Finish the inspection and ask the advisor to publish the estimate before starting labor."
            : !inspection.customer_authorized_at
              ? "Waiting for the customer to respond to the estimate."
              : !inspection.advisor_acknowledged_at
                ? "Ask the service advisor to acknowledge the customer decisions before starting labor."
                : "The current estimate has no approved repair work."}
        </p>
      )}
      {!closed && can("qc.signoff") && (
        <Panel
          className="quality-check"
          title="Quality control"
          description={`Current outcome: ${order.qc_status}. Verify repairs and the road test, then record a pass or failure.`}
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
          {order.qc_status === "failed" && (
            <p role="status" className="rounded-md border border-warning/40 p-3 text-sm">
              QC failed. Use Return for rework on the affected completed task above, then repeat QC.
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
            data={{ roadTest, repairCheck, passed, note }}
            disabled={!roadTest || !repairCheck || note.trim().length < 3}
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
}: {
  task: import("@/lib/operations").Row<"work_tasks">;
  orderId: string;
  editable: boolean;
}) {
  const [note, setNote] = useState(task.blocker ?? "");
  return (
    <article className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>{task.title}</strong>
        <span key={task.state} className="amount-change text-sm text-muted-foreground">
          {taskStateLabel[task.state]}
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

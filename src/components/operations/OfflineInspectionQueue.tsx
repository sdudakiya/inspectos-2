import { subscribeOutbox } from "@/lib/outbox-events";
import { useEffect, useState, useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";
import {
  pendingInspections,
  syncInspections,
  discardInspection,
  type OfflineJob,
} from "@/lib/offline-inspections";
import { Button } from "@/components/ui/button";
export function OfflineInspectionQueue() {
  const { me, can } = useAuth();
  const [jobs, setJobs] = useState<OfflineJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const qc = useQueryClient();
  useEffect(() => {
    let active = true;
    setJobs([]);
    const refresh = () => {
      setOnline(navigator.onLine);
      if (me?.userId && me.shop?.id)
        void pendingInspections(me.userId, me.shop.id)
          .then((rows) => {
            if (active) {
              setJobs(rows);
              setStorageError(null);
            }
          })
          .catch(() => {
            if (active)
              setStorageError(
                "Saved offline work could not be read from this device. Keep this page open and check browser storage before continuing.",
              );
          });
    };
    refresh();
    const unsubscribe = subscribeOutbox(refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [me?.userId, me?.shop?.id]);
  const syncing = useRef(false);
  const shop = me?.shop?.id;
  const user = me?.userId;
  const editable =
    can("dvi.edit") ||
    can("ro.create") ||
    can("ro.transition") ||
    can("parts.manage") ||
    can("repair.perform") ||
    can("reports.shop");
  const flush = useCallback(
    async (automatic: boolean) => {
      if (!user || !shop || !editable || syncing.current) return;
      syncing.current = true;
      setBusy(true);
      try {
        const count = await syncInspections(user, shop, automatic);
        if (count) {
          await Promise.all(
            ["dvi", "dvi-versions", "operations", "board", "order"].map((key) =>
              qc.invalidateQueries({ queryKey: [key] }),
            ),
          );
          toast.success(
            count === 1 ? "1 queued item synced" : String(count) + " queued items synced",
          );
        }
        const remaining = await pendingInspections(user, shop);
        if (remaining.some((j) => j.error))
          toast.error("Review the remaining items in the offline work outbox.");
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        syncing.current = false;
        setBusy(false);
      }
    },
    [user, shop, editable, qc],
  );
  const hasPendingJobs = jobs.some((job) => !job.error);
  useEffect(() => {
    // The outbox read can finish after the browser fires its online event.
    if (online && hasPendingJobs) void flush(true);
  }, [flush, hasPendingJobs, online]);
  if (!jobs.length && !storageError && online) return null;
  return (
    <aside
      className="max-h-48 shrink-0 space-y-2 overflow-y-auto border-b bg-secondary px-4 py-3 text-sm"
      aria-label="Offline work outbox"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center gap-3">
        <strong>
          {online
            ? "Offline work outbox"
            : editable
              ? "Offline · check-ins, order changes, repair tasks, labor clocks, parts requests, invoices, payment records, inspection edits, appointments and stock adjustments can be queued on this device"
              : "Offline · workshop data may be out of date until you reconnect"}
        </strong>
        {!!jobs.length && (
          <span>
            {jobs.length} queued item{jobs.length === 1 ? "" : "s"} in {me?.shop?.name}
          </span>
        )}
        {jobs.length > 0 && (
          <Button
            size="sm"
            disabled={!online || busy || !editable}
            onClick={() => void flush(false)}
          >
            {busy ? "Syncing…" : "Sync queued work"}
          </Button>
        )}
      </div>
      {storageError && (
        <p className="text-xs font-medium text-destructive" role="alert" aria-live="assertive">
          {storageError}
        </p>
      )}
      {jobs.map((job) => (
        <div key={job.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {job.title} · {job.kind}
            {job.kind === "appointment" &&
              " · " + job.args.kind + " · " + new Date(job.args.startsAt).toLocaleString()}
            {job.error && ` · ${job.error}`}
          </span>
          <div className="flex gap-3">
            {job.kind === "finding" && (
              <details>
                <summary className="cursor-pointer underline">View queued edits</summary>
                <p className="max-w-lg whitespace-pre-wrap py-2">
                  {job.args.p_condition} · {job.args.p_notes} · Estimate:{" "}
                  {job.args.p_cost ?? "Not set"}
                </p>
              </details>
            )}
            {job.kind === "photo" && (
              <button
                className="underline"
                onClick={() => {
                  const url = URL.createObjectURL(job.original);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = job.original.name;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                Save original photo
              </button>
            )}
            {job.kind === "appointment" && (
              <details>
                <summary className="cursor-pointer underline">View booking details</summary>
                <p className="max-w-lg whitespace-pre-wrap py-2">
                  {job.args.phone}
                  {job.args.note ? " · " + job.args.note : ""}
                  {" · Pending server capacity and permission checks"}
                </p>
              </details>
            )}
            {job.kind === "transition" && (
              <details>
                <summary className="cursor-pointer underline">View transition details</summary>
                <p className="max-w-lg whitespace-pre-wrap py-2">
                  Expected order version {job.args.p_expected_version ?? "not set"}
                  {job.args.p_notes ? " · " + job.args.p_notes : ""}
                  {" · Pending server workflow, permission and version checks"}
                </p>
              </details>
            )}
            {job.kind === "stock" && (
              <details>
                <summary className="cursor-pointer underline">View stock adjustment</summary>
                <p className="max-w-lg whitespace-pre-wrap py-2">
                  {job.args.sku} · {job.args.quantity > 0 ? "+" : ""}
                  {job.args.quantity} · {job.args.note}
                  {" · Pending server permission and stock validation"}
                </p>
              </details>
            )}
            {job.kind === "work_action" && (
              <details>
                <summary className="cursor-pointer underline">View queued details</summary>
                <p className="max-w-lg whitespace-pre-wrap py-2">
                  {job.args.action === "task"
                    ? `Task · ${String(job.args.data.state ?? "update")}`
                    : job.args.action === "clock_start" || job.args.action === "clock_stop"
                      ? `Labor · ${job.args.action === "clock_start" ? "start" : "stop"}`
                      : job.args.action === "part_create"
                        ? `Part request · ${String(job.args.data.title ?? "New part")} · ${String(job.args.data.sku ?? "No SKU")} · Qty ${String(job.args.data.quantity ?? 1)}`
                        : job.args.action === "part_update"
                          ? `Parts request · ${String(job.args.data.state ?? "update")}`
                          : job.args.action === "invoice"
                            ? `Invoice · ${String(job.args.data.number ?? "New invoice")}`
                            : job.args.action === "invoice_void"
                              ? "Invoice void"
                              : job.args.action === "payment_failed"
                                ? "Failed payment record"
                                : `${job.args.action === "refund" ? "Refund" : "Payment"} record · ${String(job.args.data.amountCents ?? 0)} cents`}
                  {" · Pending server permission and "}
                  {job.args.action === "invoice" ||
                  job.args.action === "payment" ||
                  job.args.action === "refund" ||
                  job.args.action === "invoice_void" ||
                  job.args.action === "payment_failed"
                    ? "invoice balance checks"
                    : "repair workflow checks"}
                </p>
              </details>
            )}
            {job.kind === "checkin" && (
              <details>
                <summary className="cursor-pointer underline">View check-in details</summary>
                <p className="max-w-lg whitespace-pre-wrap py-2">
                  {job.args.customer.firstName ?? "Existing customer"} ·{" "}
                  {job.args.vehicle.year ?? ""} {job.args.vehicle.make ?? "Existing vehicle"}{" "}
                  {job.args.vehicle.model ?? ""}
                  {" · Pending server permission and active-vehicle checks"}
                </p>
              </details>
            )}
            <button
              className="underline"
              disabled={busy}
              onClick={async () => {
                if (!confirm("Discard this queued work from this device?")) return;
                try {
                  if (!(await discardInspection(job)))
                    toast.info("The queued item changed. Review the refreshed outbox.");
                } catch {
                  toast.error("Could not discard the queued item. Check device storage and retry.");
                }
              }}
            >
              Discard
            </button>
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Queued data is saved in this browser for this account and shop. Conflicts remain here for
        review; syncing does not overwrite a newer finding. All queued financial, stock and parts
        changes are provisional until the server accepts them.
      </p>
    </aside>
  );
}

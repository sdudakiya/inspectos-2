import { useEffect, useState } from "react";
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
  const { me } = useAuth();
  const [jobs, setJobs] = useState<OfflineJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);
  const qc = useQueryClient();
  useEffect(() => {
    let active = true;
    setJobs([]);
    const refresh = () => {
      setOnline(navigator.onLine);
      if (me?.userId && me.shop?.id)
        void pendingInspections(me.userId, me.shop.id)
          .then((rows) => {
            if (active) setJobs(rows);
          })
          .catch(() => {});
    };
    refresh();
    window.addEventListener("inspection-outbox", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      active = false;
      window.removeEventListener("inspection-outbox", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [me?.userId, me?.shop?.id]);
  if (!jobs.length && online) return null;
  return (
    <aside
      className="max-h-48 shrink-0 space-y-2 overflow-y-auto border-b bg-secondary px-4 py-3 text-sm"
      aria-label="Offline inspection queue"
    >
      <div className="flex flex-wrap items-center gap-3">
        <strong>
          {online ? "Inspection outbox" : "Offline — inspection edits can be queued on this device"}
        </strong>
        {!!jobs.length && (
          <span>
            {jobs.length} pending save{jobs.length === 1 ? "" : "s"} in {me?.shop?.name}
          </span>
        )}
        {jobs.length > 0 && (
          <Button
            size="sm"
            disabled={!online || busy}
            onClick={async () => {
              if (!me?.shop) return;
              setBusy(true);
              try {
                const count = await syncInspections(me.userId, me.shop.id);
                await qc.invalidateQueries({ queryKey: ["dvi"] });
                toast.success(`${count} queued saves synced`);
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Syncing…" : "Sync queued inspections"}
          </Button>
        )}
      </div>
      {jobs.map((job) => (
        <div key={job.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {job.title} · {job.kind}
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
            <button
              className="underline"
              disabled={busy}
              onClick={() => {
                if (confirm("Discard this queued inspection edit or photo from this device?"))
                  void discardInspection(job.id);
              }}
            >
              Discard
            </button>
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Queued data is saved in this browser for this account and shop. Conflicts remain here for
        review; syncing does not overwrite a newer finding.
      </p>
    </aside>
  );
}

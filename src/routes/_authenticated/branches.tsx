import { privatePageHead } from "@/lib/page-head";
import { LoadingRows } from "@/components/ui/skeleton";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { useRuntime } from "@/lib/admin";
import { useAuth } from "@/lib/auth-context";
import { branchesQuery } from "@/lib/operations";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Panel, Field, inputClass } from "@/components/operations/ActionForm";
import { Building2, Check, CheckCircle2, Plus, RefreshCw, Warehouse } from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/branches")({
  head: () => privatePageHead("Branches — ClaritAuto", "View and manage your workshop branches."),
  component: Branches,
});

function Branches() {
  const { me, can } = useAuth();
  const features = useRuntime().data?.features;
  const qc = useQueryClient();
  const branches = useQuery(branchesQuery);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function select(shop?: string) {
    setBusy(true);
    try {
      await qc.cancelQueries();
      if (shop) {
        window.location.assign("/app/" + shop + "/board");
        return;
      }
      const { data, error } = await supabase.rpc("admin_change", {
        action_name: "local_branch",
        payload: { name },
      });
      if (error) throw error;
      window.location.assign("/app/" + (data as { shop: string }).shop + "/settings");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!can("staff.manage")) {
    return (
      <div className="flex h-96 flex-col items-center justify-center p-6 text-center">
        <p className="text-xs text-muted-foreground">
          Only owners and branch operators can manage multi-shop branches.
        </p>
      </div>
    );
  }

  return (
    <div className="branches-page page max-w-3xl space-y-6 animate-fade-in">
      {/* ── Page Header ── */}
      <div>
        <h1>Locations</h1>
        <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
          Choose the shop you want to work in.
        </p>
      </div>

      {/* ── Branch list panel ── */}
      <Panel title="Active Locations">
        {branches.isError ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <span>Locations could not be retrieved.</span>
            <Button size="sm" variant="secondary" onClick={() => void branches.refetch()}>
              <RefreshCw className="mr-1 h-3 w-3" /> Retry
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {branches.isPending && <LoadingRows label="Loading branches" count={2} variant="row" />}
            {branches.isSuccess && !branches.data?.length && (
              <p>No branches yet. Ask your shop owner to add a branch.</p>
            )}
            {branches.data?.map((b) => {
              const isCurrent = b.id === me?.shop?.id;
              return (
                <div
                  key={b.id}
                  className={cn(
                    "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border p-3.5 transition-all",
                    isCurrent
                      ? "border-primary/50 bg-primary/10 shadow-glow-primary/15"
                      : "border-border/40 bg-card/40 hover:border-border/70",
                  )}
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className={cn(
                        "grid h-8 w-8 place-items-center rounded-lg text-xs font-bold",
                        isCurrent
                          ? "bg-primary text-primary-foreground"
                          : "bg-card text-muted-foreground",
                      )}
                    >
                      <Warehouse className="h-4 w-4" />
                    </div>
                    <div>
                      <span className="font-semibold text-sm text-foreground">{b.name}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        Shop ID: {b.id.slice(0, 8)}…
                      </span>
                    </div>
                  </div>

                  <div>
                    {isCurrent ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/15 px-3 py-1 font-semibold text-xs text-primary">
                        <Check className="h-3.5 w-3.5" /> Current
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void select(b.id)}
                        className="w-full sm:w-auto h-8 rounded-xl text-xs font-semibold"
                      >
                        Switch To Branch
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      {/* ── Create New Branch Panel ── */}
      {features?.branches !== false && (
        <Panel
          title="Establish New Branch"
          description="Add a new physical location under your multi-shop organization. It inherits your organization settings with dedicated work queues."
        >
          <div className="space-y-3">
            <Field label="Branch Location Name">
              <input
                className={inputClass}
                placeholder="e.g. Westside Service Center"
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>

            <Button
              className="h-10 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-glow-primary transition-all active:scale-95"
              disabled={busy || name.trim().length < 2}
              onClick={() => void select()}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {busy ? "Provisioning Location…" : "Create Location & Switch"}
            </Button>
          </div>
        </Panel>
      )}
    </div>
  );
}

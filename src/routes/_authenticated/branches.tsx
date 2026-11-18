import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";
import { branchesQuery } from "@/lib/operations";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Panel, Field, inputClass } from "@/components/operations/ActionForm";
export const Route = createFileRoute("/_authenticated/branches")({
  head: () => ({ meta: [{ title: "Branches — ClaritAuto" }] }),
  component: Branches,
});
function Branches() {
  const { me, can, refresh } = useAuth();
  const qc = useQueryClient();
  const branches = useQuery(branchesQuery);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  async function select(shop?: string) {
    setBusy(true);
    try {
      await qc.cancelQueries();
      const { error } = await supabase.rpc("manage_branch", {
        p_name: shop ? undefined : name,
        p_shop: shop,
      });
      if (error) throw error;
      window.localStorage.setItem("claritauto-active-branch", `${me?.userId}:${Date.now()}`);
      qc.clear();
      await refresh();
      setName("");
      toast.success(shop ? "Branch selected" : "Branch created — complete its setup in Settings");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!can("staff.manage"))
    return <p className="p-6">Only owners and branch operators can manage branches.</p>;
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-5">
      <div>
        <p className="label-caps text-primary">Organization</p>
        <h1 className="mt-1 text-3xl font-bold">Branches</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Switch the active shop for this account. Finish pending edits and stop your labor clock
          first. Staff and customer records stay scoped to each branch.
        </p>
      </div>
      <Panel title="Your branches">
        {branches.isError ? (
          <p role="alert">
            Branches could not be loaded.{" "}
            <button onClick={() => void branches.refetch()}>Retry</button>
          </p>
        ) : (
          branches.data?.map((b) => (
            <div key={b.id} className="flex items-center justify-between gap-4 border-t py-3">
              <span className="font-medium">{b.name}</span>
              {b.id === me?.shop?.id ? (
                <span className="text-sm text-primary">Current branch</span>
              ) : (
                <Button variant="secondary" disabled={busy} onClick={() => void select(b.id)}>
                  Switch branch
                </Button>
              )}
            </div>
          ))
        )}
      </Panel>
      <Panel
        title="Create a branch"
        description="The new branch belongs to the same organization and inherits regional settings. Its orders start empty. You become a multi-shop operator with access to both branches."
      >
        <Field label="Branch name">
          <input
            className={inputClass}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Button disabled={busy || name.trim().length < 2} onClick={() => void select()}>
          {busy ? "Saving…" : "Create branch & switch"}
        </Button>
      </Panel>
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { formatMoney } from "@/lib/locale";
import { Panel, inputClass } from "@/components/operations/ActionForm";
export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({ meta: [{ title: "Shop performance — ClaritAuto" }] }),
  component: Reports,
});
type Report = {
  id: string;
  name: string;
  currency: string | null;
  active: number;
  overdue: number;
  avgCycleHours: number | null;
  published: number;
  decided: number;
  recommendedItems: number;
  approvedItems: number;
  approvedCents: number;
  bays: number;
  occupiedBays: number;
  laborHours: number;
  invoicedCents: number;
  netPaymentsCents: number;
  workload: { id: string; name: string; orders: number; laborHours: number }[];
};
function Reports() {
  const { me, can } = useAuth();
  const [days, setDays] = useState(30);
  const [all, setAll] = useState(false);
  const report = useQuery({
    queryKey: ["reports", me?.shop?.id, days, all],
    enabled: can("reports.shop"),
    refetchInterval: 60000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("operations_report", {
        p_days: days,
        p_all_branches: all,
      });
      if (error) throw error;
      return data as unknown as Report[];
    },
  });
  if (!can("reports.shop"))
    return <p className="p-6">Shop reports are available to owners and service advisors.</p>;
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-5">
      <div>
        <p className="label-caps text-primary">Management overview</p>
        <h1 className="mt-1 text-3xl font-bold">Shop performance</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Live workload and bay occupancy, alongside period totals. Each branch keeps its own
          currency.
        </p>
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm">
          Period
          <select
            className={inputClass}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 365 days</option>
          </select>
        </label>
        {can("reports.mso") && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            Compare my branches
          </label>
        )}
      </div>
      {report.isError ? (
        <p role="alert">
          Reports could not be loaded.{" "}
          <button className="underline" onClick={() => void report.refetch()}>
            Retry
          </button>
        </p>
      ) : report.isPending ? (
        <p>Loading performance…</p>
      ) : (
        report.data?.map((r) => (
          <Panel key={r.id} title={r.name}>
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              {[
                ["Active vehicles", r.active],
                ["Overdue promises", r.overdue],
                ["Bays occupied now", `${r.occupiedBays}/${r.bays}`],
                ["Average completed cycle", r.avgCycleHours == null ? "—" : `${r.avgCycleHours} h`],
                [
                  "Estimate response rate",
                  r.published ? `${Math.round((r.decided / r.published) * 100)}%` : "—",
                ],
                [
                  "Recommended work approved",
                  r.recommendedItems
                    ? `${Math.round((r.approvedItems / r.recommendedItems) * 100)}%`
                    : "—",
                ],
                ["Recorded labor", `${r.laborHours} h`],
                ["Issued invoices", formatMoney(r.invoicedCents, r.currency, me?.shop?.locale)],
                [
                  "Net manual payments",
                  formatMoney(r.netPaymentsCents, r.currency, me?.shop?.locale),
                ],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <p className="label-caps">{label}</p>
                  <p className="mt-2 text-2xl font-bold">{value}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {r.decided} of {r.published} estimates published in the period have customer
              decisions; both approvals and declines count as responses. Work approval rate counts
              approved recommendations across estimate versions published in the period. Cycle time
              uses orders currently completed with their latest status change in the period. Labor
              includes running clocks. Payment totals are records of external transactions.
            </p>
            {!!r.workload.length && (
              <div className="border-t pt-4">
                <h3 className="font-semibold">Assigned technician workload</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {r.workload.map((w) => (
                    <li key={w.id} className="flex justify-between gap-4">
                      <span>{w.name}</span>
                      <span>
                        {w.orders} active vehicles · {w.laborHours} labor hours
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
        ))
      )}
    </div>
  );
}

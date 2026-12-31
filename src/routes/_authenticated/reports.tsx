import { privatePageHead } from "@/lib/page-head";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useRuntime } from "@/lib/admin";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { formatMoney } from "@/lib/locale";
import { Panel } from "@/components/operations/ActionForm";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Layers,
  RefreshCw,
  TrendingUp,
  User,
  Warehouse,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () =>
    privatePageHead("Shop performance — ClaritAuto", "Review workshop activity and performance."),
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
  const features = useRuntime().data?.features;
  const [days, setDays] = useState(30);
  const [all, setAll] = useState(false);

  const report = useQuery({
    queryKey: ["reports", me?.shop?.id, days, all],
    enabled: features?.reports !== false && can("reports.shop"),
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

  if (features?.reports === false)
    return <p className="page">Reports are disabled for this workshop.</p>;
  if (!can("reports.shop")) {
    return (
      <div className="flex h-96 flex-col items-center justify-center p-6 text-center">
        <p className="text-xs text-muted-foreground">
          Shop performance reports are restricted to owners and service advisors.
        </p>
      </div>
    );
  }

  const PERIODS = [
    { label: "7 Days", value: 7 },
    { label: "30 Days", value: 30 },
    { label: "90 Days", value: 90 },
    { label: "1 Year", value: 365 },
  ];

  return (
    <div className="reports-page page max-w-6xl space-y-6 animate-fade-in">
      {/* ── Page Header & Period Selector ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1>Shop performance</h1>
        </div>

        {/* Period Selector Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-border/50 bg-card/60 p-1">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                aria-pressed={days === p.value}
                onClick={() => setDays(p.value)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                  days === p.value
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>

          {can("reports.mso") && (
            <label className="flex items-center gap-2 rounded-xl border border-border/50 glass px-3 py-1.5 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => setAll(e.target.checked)}
                className="rounded border-border"
              />
              <span className="font-medium">Compare Branches</span>
            </label>
          )}
        </div>
      </div>

      {/* ── Error Banner ── */}
      {report.isError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <span>Performance metrics could not be loaded.</span>
          <Button size="sm" variant="secondary" onClick={() => void report.refetch()}>
            <RefreshCw className="mr-1 h-3 w-3" /> Retry
          </Button>
        </div>
      )}

      {/* ── Content Skeletons ── */}
      {report.isSuccess && !report.data?.length ? (
        <p>No activity for this period. Choose another date range.</p>
      ) : report.isPending ? (
        <div
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
          role="status"
          aria-label="Loading performance metrics"
        >
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
      ) : (
        report.data?.map((r) => {
          const estimateRate = r.published ? Math.round((r.decided / r.published) * 100) : 0;
          const approvalRate = r.recommendedItems
            ? Math.round((r.approvedItems / r.recommendedItems) * 100)
            : 0;

          return (
            <div key={r.id} className="space-y-6">
              {/* Branch Header if MSO */}
              {all && (
                <div className="flex items-center gap-2 border-b border-border/40 pb-2">
                  <Warehouse className="h-4 w-4 text-primary" />
                  <h2 className="font-display text-xl font-bold">{r.name}</h2>
                </div>
              )}

              {/* KPI Dashboard Grid */}
              <div key={days} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {/* Active Vehicles */}
                <KpiCard
                  label="Active Vehicles"
                  value={r.active}
                  icon={Activity}
                  hint="Currently on floor"
                />

                {/* Overdue Promises */}
                <KpiCard
                  label="Overdue Promises"
                  value={r.overdue}
                  icon={AlertTriangle}
                  tone={r.overdue > 0 ? "destructive" : "muted"}
                  hint="Past promised ETA"
                />

                {/* Bay Occupancy */}
                <KpiCard
                  label="Bay Occupancy"
                  value={`${r.occupiedBays} / ${r.bays}`}
                  icon={Warehouse}
                  hint="Stalls currently in use"
                />

                {/* Average Cycle Time */}
                <KpiCard
                  label="Avg Cycle Time"
                  value={r.avgCycleHours == null ? "—" : `${r.avgCycleHours} h`}
                  icon={Clock}
                  hint="Turnaround on completed orders"
                />

                {/* Estimate Response Rate */}
                <KpiCard
                  label="Estimate Response"
                  value={r.published ? `${estimateRate}%` : "—"}
                  icon={TrendingUp}
                  tone={estimateRate >= 70 ? "success" : "warning"}
                  hint={`${r.decided} of ${r.published} decided`}
                />

                {/* Recommended Work Approved */}
                <KpiCard
                  label="Work Approved"
                  value={r.recommendedItems ? `${approvalRate}%` : "—"}
                  icon={CheckCircle2}
                  tone={approvalRate >= 60 ? "success" : "muted"}
                  hint={`${r.approvedItems} of ${r.recommendedItems} recommendations`}
                />

                {/* Recorded Labor */}
                <KpiCard
                  label="Billed Labor"
                  value={`${r.laborHours} h`}
                  icon={BarChart3}
                  hint="Logged clock hours"
                />

                {/* Invoiced Production */}
                <KpiCard
                  label="Invoiced Total"
                  value={formatMoney(r.invoicedCents, r.currency, me?.shop?.locale)}
                  icon={ArrowUpRight}
                  tone="primary"
                  hint={`Net payments: ${formatMoney(r.netPaymentsCents, r.currency, me?.shop?.locale)}`}
                />
              </div>

              {/* Technician Workload breakdown */}
              {!!r.workload.length && (
                <section className="rounded-2xl border border-border/50 glass p-5 shadow-glass space-y-4">
                  <div className="flex items-center gap-2">
                    <User className="h-4 w-4 text-primary" />
                    <h3 className="font-display text-base font-bold text-foreground">
                      Technician Workload & Output
                    </h3>
                  </div>

                  <div className="space-y-3">
                    {r.workload.map((w) => {
                      const maxHours = Math.max(...r.workload.map((x) => x.laborHours), 1);
                      const percent = Math.min(Math.round((w.laborHours / maxHours) * 100), 100);

                      return (
                        <div
                          key={w.id}
                          className="space-y-1.5 rounded-xl border border-border/30 bg-card/40 p-3"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-foreground">{w.name}</span>
                            <span className="text-muted-foreground font-mono">
                              {w.orders} vehicles ·{" "}
                              <strong className="text-foreground">{w.laborHours} hrs</strong>
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-muted/60 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary transition-all duration-500"
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Explanatory notes */}
              <div className="rounded-xl border border-border/30 bg-card/20 p-3.5 text-[11px] text-muted-foreground leading-relaxed">
                Estimate response rate accounts for all published estimates with customer approval
                or decline. Cycle time is derived from completed repair orders during this
                timeframe. Labor represents accumulated technician clock intervals.
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  hint,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ElementType;
  hint?: string;
  tone?: "default" | "primary" | "success" | "warning" | "destructive" | "muted";
}) {
  return (
    <div className="ticket flex flex-col justify-between space-y-2">
      <div className="flex items-center justify-between">
        <span className="label-caps">{label}</span>
        <div
          className={cn(
            "grid h-6 w-6 place-items-center rounded-lg text-xs",
            tone === "primary" && "bg-primary/15 text-primary",
            tone === "success" && "bg-success/15 text-success",
            tone === "warning" && "bg-warning/15 text-warning",
            tone === "destructive" && "bg-destructive/15 text-destructive",
            (tone === "default" || tone === "muted") && "bg-card text-muted-foreground",
          )}
        >
          <Icon className="h-3.5 w-3.5" />
        </div>
      </div>

      <div>
        <div
          className={cn(
            "font-display text-2xl font-bold tracking-tight",
            tone === "primary" && "text-primary",
            tone === "destructive" && "text-destructive",
          )}
        >
          {value}
        </div>
        {hint && <p className="mt-0.5 text-[11px] text-muted-foreground truncate">{hint}</p>}
      </div>
    </div>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Car, Clock, Layers, Plus, RefreshCw, Search, Warehouse, Wrench } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import { formatDuration, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  activeBayOrders,
  baysQuery,
  boardQuery,
  statusesQuery,
  customerLabel,
  vehicleLabel,
  type Bay,
  type BoardOrder,
} from "@/lib/shop-data";

export const Route = createFileRoute("/_authenticated/bays")({
  head: () => ({
    meta: [
      { title: "BayWatch — ClaritAuto" },
      { name: "description", content: "See which bays are busy and assign vehicles to open bays." },
      { property: "og:title", content: "BayWatch — ClaritAuto" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:description",
        content: "See which bays are busy and assign vehicles to open bays.",
      },
    ],
  }),
  component: BayWatch,
});

function BayWatch() {
  const { can } = useAuth();
  const baysResult = useQuery(baysQuery);
  const ordersResult = useQuery(boardQuery);
  const statusesResult = useQuery(statusesQuery);
  const { data: bays = [], isPending: bp } = baysResult;
  const { data: orders = [], isPending: op } = ordersResult;
  const { data: statuses = [], isPending: sp } = statusesResult;
  const loading = bp || op || sp;
  const loadError = baysResult.isError || ordersResult.isError || statusesResult.isError;
  const now = useNow();
  const [assigning, setAssigning] = useState<Bay | null>(null);
  const [assignFilter, setAssignFilter] = useState("");
  const qc = useQueryClient();

  const statusById = useMemo(() => new Map(statuses.map((s) => [s.id, s])), [statuses]);
  const active = activeBayOrders(orders, statuses);
  const occupant = (bayId: string) => active.find((o) => o.bay_id === bayId);
  const unassigned = active.filter((o) => !o.bay_id);

  const busyCount = bays.filter((b) => occupant(b.id)).length;
  const occupancyPercent = bays.length > 0 ? Math.round((busyCount / bays.length) * 100) : 0;

  if (!can("ro.assign_bay")) {
    return (
      <div className="flex h-96 flex-col items-center justify-center p-6 text-center">
        <p className="text-xs text-muted-foreground">
          BayWatch is restricted to service advisors and shop managers.
        </p>
      </div>
    );
  }

  async function assign(order: BoardOrder, bayId: string | null) {
    const { error } = await supabase.rpc("assign_bay", {
      p_order: order.id!,
      p_bay: bayId as string,
      p_expected_version: order.row_version!,
    });
    if (error) return toast.error(parseAppError(error).message);
    toast.success(
      bayId ? `RO #${order.ro_number} assigned to bay` : `RO #${order.ro_number} released from bay`,
    );
    qc.invalidateQueries({ queryKey: ["board"] });
    setAssigning(null);
  }

  const filteredUnassigned = unassigned.filter((o) => {
    if (!assignFilter.trim()) return true;
    const q = assignFilter.toLowerCase();
    return (
      (o.ro_number ? o.ro_number.toString().includes(q) : false) ||
      customerLabel(o).toLowerCase().includes(q) ||
      vehicleLabel(o).toLowerCase().includes(q) ||
      (o.license_plate?.toLowerCase().includes(q) ?? false)
    );
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 pb-20 animate-fade-in">
      {/* ── Page Header & Floor Utilization ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <p className="label-caps text-primary">Floor Management</p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            BayWatch
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Live status of physical shop stalls, vehicle assignments, and floor occupancy.
          </p>
        </div>

        {/* Utilization chip & progress bar */}
        <div className="flex items-center gap-3 rounded-2xl border border-border/60 glass p-3 shadow-glass">
          <div className="text-right">
            <span className="font-mono text-xs font-bold text-foreground">
              {busyCount} / {bays.length} occupied
            </span>
            <span className="block text-[11px] text-muted-foreground">
              {unassigned.length} waiting for a bay
            </span>
          </div>
          <div className="h-9 w-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center font-mono text-xs font-bold text-primary">
            {occupancyPercent}%
          </div>
        </div>
      </div>

      {/* ── Error Banner ── */}
      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <span>Could not refresh bay allocation.</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void Promise.all([
                baysResult.refetch(),
                ordersResult.refetch(),
                statusesResult.refetch(),
              ])
            }
          >
            <RefreshCw className="mr-1.5 h-3 w-3" /> Retry
          </Button>
        </div>
      )}

      {/* ── Bays Visual Grid ── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {loading &&
          Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="rounded-2xl border border-border/40 glass p-4 space-y-3">
              <div className="flex justify-between items-center">
                <Skeleton className="h-6 w-24 rounded-lg" />
                <Skeleton className="h-4 w-12 rounded-md" />
              </div>
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-8 w-full rounded-xl" />
            </div>
          ))}

        {!loading &&
          !loadError &&
          bays.map((b) => {
            const o = occupant(b.id);
            const st = o ? statusById.get(o.current_status_id!) : null;

            return (
              <div
                key={b.id}
                className={cn(
                  "relative overflow-hidden rounded-2xl border glass p-4 shadow-glass transition-all duration-200 flex flex-col justify-between",
                  o
                    ? "border-primary/50 shadow-glow-primary/10"
                    : "border-border/40 border-dashed hover:border-secondary/50",
                )}
              >
                {/* Active occupancy top indicator */}
                {o && (
                  <div className="absolute inset-x-0 top-0 h-1 bg-primary shadow-glow-primary" />
                )}

                <div>
                  {/* Header: Bay Name + Type */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div
                        className={cn(
                          "grid h-7 w-7 place-items-center rounded-lg text-xs font-bold",
                          o ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                        )}
                      >
                        <Warehouse className="h-3.5 w-3.5" />
                      </div>
                      <h2 className="font-display text-base font-bold text-foreground">{b.name}</h2>
                    </div>
                    <span className="rounded-md bg-card/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground uppercase tracking-wider">
                      {b.bay_type}
                    </span>
                  </div>

                  {/* Body: Occupant info or Empty Slot */}
                  {o ? (
                    <div className="mt-3.5 space-y-2">
                      <Link
                        to="/ro/$orderId"
                        params={{ orderId: o.id! }}
                        className="block rounded-xl border border-border/40 bg-card/40 p-2.5 transition-colors hover:border-primary/40 hover:bg-card/70"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-primary">
                            RO #{o.ro_number}
                          </span>
                          {st && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{ backgroundColor: `${st.color_hex}26`, color: st.color_hex }}
                            >
                              {st.label}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-semibold text-xs text-foreground truncate">
                          {customerLabel(o)}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {vehicleLabel(o)}
                        </div>
                      </Link>

                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono px-1">
                        <Clock className="h-3 w-3 text-primary" />
                        <span>
                          Occupied:{" "}
                          {formatDuration((now - new Date(o.status_updated_at!).getTime()) / 1000)}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 py-4 rounded-xl border border-dashed border-border/30 bg-card/20 text-center">
                      <p className="text-xs font-medium text-secondary">Available / Open</p>
                    </div>
                  )}
                </div>

                {/* Footer Action */}
                <div className="mt-4 pt-2 border-t border-border/30">
                  {o
                    ? can("ro.assign_bay") && (
                        <Button
                          size="sm"
                          variant="secondary"
                          className="w-full h-8 rounded-xl text-xs font-semibold hover:border-destructive/40 hover:text-destructive"
                          onClick={() => assign(o, null)}
                        >
                          Release Bay
                        </Button>
                      )
                    : can("ro.assign_bay") && (
                        <Button
                          size="sm"
                          className="w-full h-8 rounded-xl bg-primary/10 border border-primary/20 text-xs font-semibold text-primary hover:bg-primary hover:text-primary-foreground transition-all"
                          onClick={() => {
                            setAssignFilter("");
                            setAssigning(b);
                          }}
                          disabled={!unassigned.length}
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          Assign Vehicle
                        </Button>
                      )}
                </div>
              </div>
            );
          })}
      </div>

      {/* ── Assign Vehicle Dialog ── */}
      <Dialog open={!!assigning} onOpenChange={(o) => !o && setAssigning(null)}>
        <DialogContent className="max-w-md glass-raised border-border/80 p-5 space-y-4">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-bold">
              Assign Vehicle to {assigning?.name}
            </DialogTitle>
          </DialogHeader>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-9 rounded-xl border-border/60 bg-card/60 pl-8 text-xs"
              placeholder="Search by RO #, customer, or vehicle..."
              value={assignFilter}
              onChange={(e) => setAssignFilter(e.target.value)}
            />
          </div>

          <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
            {!filteredUnassigned.length && (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No matching unassigned vehicles available.
              </p>
            )}

            {filteredUnassigned.map((o) => (
              <button
                key={o.id}
                onClick={() => assigning && assign(o, assigning.id)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-border/40 glass p-3 text-left transition-colors hover:border-primary/50 hover:bg-card/70"
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-primary">#{o.ro_number}</span>
                    <span className="font-semibold text-xs text-foreground">
                      {customerLabel(o)}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    {vehicleLabel(o)}
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <span className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-semibold text-foreground">
                    {statusById.get(o.current_status_id!)?.label}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

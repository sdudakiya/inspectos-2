import { useRuntime } from "@/lib/admin";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import {
  statusesQuery,
  vendorsQuery,
  activeBayOrders,
  baysQuery,
  staffQuery,
  boardQuery,
  customerLabel,
  type BoardOrder,
} from "@/lib/shop-data";
import { transitionOrder } from "@/api/shop.functions";
import { queueInspection, type OfflineTransitionArgs } from "@/lib/offline-inspections";

function toLocalDatetimeInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function isTransportFailure(error: unknown) {
  const value = error as { name?: string; message?: string } | null;
  return (
    value?.name === "TypeError" ||
    /failed to fetch|fetch failed|network request failed|networkerror|load failed/i.test(
      value?.message ?? "",
    )
  );
}

export function TransitionDialog({
  order,
  onClose,
  targetStatusCode,
}: {
  order: BoardOrder | null;
  onClose: () => void;
  targetStatusCode?: string;
}) {
  const { data: statuses = [] } = useQuery(statusesQuery);
  const { data: vendors = [] } = useQuery(vendorsQuery);
  const { data: bays = [] } = useQuery(baysQuery);
  const { data: staff = [] } = useQuery(staffQuery);
  const { data: board = [] } = useQuery(boardQuery);
  const { can, me } = useAuth();
  const baysEnabled = useRuntime().data?.features?.bays !== false;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tech, setTech] = useState("");
  const [bay, setBay] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [vendor, setVendor] = useState<string>("");
  const [qc_, setQc] = useState(false);
  const [eta, setEta] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!order) return;
    const cur = statuses.find((s) => s.id === order.current_status_id);
    const nextForward = statuses
      .filter((s) => cur && s.step_order > cur.step_order)
      .sort((a, b) => a.step_order - b.step_order)[0];
    const requested = targetStatusCode
      ? statuses.find((s) => s.status_code === targetStatusCode)
      : undefined;
    const requestedAllowed =
      requested &&
      cur &&
      (requested.step_order <= cur.step_order || requested.id === nextForward?.id);
    setTarget((requestedAllowed ? requested?.id : nextForward?.id) ?? null);
    setVendor(order.parts_vendor_id ?? "");
    setQc(false);
    setEta("");
    setNotes("");
    setTech(order.assigned_technician_id ?? "");
    setBay(order.bay_id ?? "");
  }, [order, statuses, targetStatusCode]);

  const tgt = useMemo(() => statuses.find((s) => s.id === target), [statuses, target]);
  const cur = useMemo(
    () => statuses.find((s) => s.id === order?.current_status_id),
    [statuses, order],
  );
  const nextForward = useMemo(
    () =>
      statuses
        .filter((s) => cur && s.step_order > cur.step_order)
        .sort((a, b) => a.step_order - b.step_order)[0],
    [cur, statuses],
  );
  const startsLabor = tgt?.status_code === "IN_LABOR";
  const dviBlocked =
    cur?.status_code === "DVI_INSPECTION" &&
    !!tgt &&
    tgt.step_order > cur.step_order &&
    order?.dvi_status !== "sent" &&
    order?.dvi_status !== "approved";
  const techs = staff.filter((s) => s.is_active && s.role === "technician");
  const techOptions = [
    ...techs,
    ...staff.filter((s) => s.is_active && ["owner", "mso_admin"].includes(s.role)),
  ];
  const busyBays = new Set(
    activeBayOrders(board, statuses)
      .filter((o) => o.id !== order?.id && o.bay_id)
      .map((o) => o.bay_id),
  );
  const needsVendor = !!tgt?.requires_parts_vendor;
  const failedCheck = order?.qc_status === "failed" && !!tgt?.is_terminal;
  const needsQc = !!tgt?.requires_qc_signoff && !!tgt?.is_terminal && order?.qc_status !== "passed";
  const askEta = tgt?.time_select_mode === 2 || tgt?.time_select_mode === 4;

  async function submit() {
    if (!order?.id || !tgt || failedCheck) return;
    setBusy(true);
    try {
      const etaTime = eta ? new Date(eta).getTime() : NaN;
      const etaMinutes =
        !isNaN(etaTime) && etaTime > Date.now()
          ? Math.max(1, Math.round((etaTime - Date.now()) / (60 * 1000)))
          : !isNaN(Number(eta)) && Number(eta) > 0
            ? Number(eta)
            : undefined;

      const data: OfflineTransitionArgs = {
        p_order: order.id,
        p_status: tgt.id,
        p_expected_version: order.row_version ?? undefined,
        p_eta_minutes: etaMinutes,
        p_parts_vendor: vendor || undefined,
        p_qc_signoff: needsQc ? qc_ : undefined,
        p_notes: notes || undefined,
        p_technician:
          startsLabor && tech && tech !== order.assigned_technician_id ? tech : undefined,
        p_bay: baysEnabled && startsLabor && bay && bay !== order.bay_id ? bay : undefined,
      };
      const requestId = crypto.randomUUID();
      const queueTransition = async () => {
        if (!me?.userId || !me.shop?.id) throw new Error("Sign in to save this order change.");
        const durability = await queueInspection({
          id: "transition:" + requestId,
          kind: "transition",
          requestId,
          shopId: me.shop.id,
          userId: me.userId,
          title: `RO #${order.ro_number} → ${tgt.label}`,
          createdAt: new Date().toISOString(),
          args: data,
        });
        toast.message("Order change saved on this device; status not confirmed", {
          description:
            (durability === "persistent"
              ? "Persistent browser storage is enabled. "
              : "Browser storage is best effort. ") +
            "The server will recheck permissions, workflow guards and the order version when the connection returns.",
        });
        onClose();
      };
      if (!navigator.onLine) {
        await queueTransition();
        return;
      }
      let res;
      try {
        res = await transitionOrder({
          data: {
            requestId,
            orderId: data.p_order,
            statusId: data.p_status,
            expectedVersion: data.p_expected_version,
            etaMinutes: data.p_eta_minutes,
            partsVendorId: data.p_parts_vendor,
            qcSignoff: data.p_qc_signoff,
            notes: data.p_notes,
            technicianId: data.p_technician,
            bayId: data.p_bay,
          },
        });
      } catch (error) {
        if (!navigator.onLine || isTransportFailure(error)) {
          await queueTransition();
          return;
        }
        throw error;
      }
      if (!res.ok) {
        if (isTransportFailure(res.error)) {
          await queueTransition();
          return;
        }
        const e = parseAppError(res.error);
        toast.error(e.retryAfterSeconds ? `${e.message} (${e.retryAfterSeconds}s)` : e.message);
        if (e.code === "STALE_VERSION") {
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["board"] }),
            qc.invalidateQueries({ queryKey: ["order", order.id] }),
          ]);
          onClose();
          toast.message("Order changed. Review the refreshed order and reopen Move.");
        }
        return;
      }
      toast.success(`RO #${order.ro_number} → ${tgt.label}`, {
        description: can("messages.send")
          ? "Open the order’s Messages tab to share a WhatsApp update."
          : undefined,
      });
      qc.invalidateQueries({ queryKey: ["board"] });
      qc.invalidateQueries({ queryKey: ["order", order.id] });
      if (tgt.status_code === "DVI_INSPECTION") {
        // Jump straight into the inspection screen; it opens on the Inspection tab.
        onClose();
        navigate({ to: "/ro/$orderId", params: { orderId: order.id } });
        return;
      }
      onClose();
    } catch (error) {
      toast.error(parseAppError(error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!order} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
          <DialogTitle className="text-xl font-bold">
            Move RO #{order?.ro_number}{" "}
            <span className="text-muted-foreground">· {order && customerLabel(order)}</span>
          </DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
          <div className="grid grid-cols-1 gap-1.5">
            {statuses.map((s) => {
              const current = s.id === order?.current_status_id;
              const skippedForwardStage =
                !!cur && s.step_order > cur.step_order && s.id !== nextForward?.id;
              return (
                <Button
                  variant="ghost"
                  key={s.id}
                  disabled={current || skippedForwardStage}
                  onClick={() => {
                    setQc(false);
                    setTarget(s.id);
                  }}
                  className={cn(
                    "h-auto w-full items-center justify-start gap-3 whitespace-normal rounded-md border px-3 py-2 text-left text-sm transition-colors",
                    target === s.id ? "border-primary bg-primary/10" : "hover:bg-accent",
                    current && "cursor-default opacity-50",
                    skippedForwardStage && "cursor-not-allowed opacity-50",
                  )}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: s.color_hex }}
                  />
                  <span className="flex-1">{s.label}</span>
                  {current && <span className="label-caps">Current</span>}
                  {skippedForwardStage && (
                    <span className="text-[10px] text-muted-foreground">
                      complete prior stage first
                    </span>
                  )}
                  {s.requires_parts_vendor && (
                    <span className="text-[10px] text-muted-foreground">vendor</span>
                  )}
                  {s.requires_qc_signoff && s.is_terminal && (
                    <span className="text-[10px] text-muted-foreground">QC</span>
                  )}
                </Button>
              );
            })}
          </div>

          {needsVendor && (
            <div>
              <Label>Parts vendor</Label>
              <Select value={vendor} onValueChange={setVendor}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose vendor" />
                </SelectTrigger>
                <SelectContent>
                  {vendors
                    .filter((v) => v.is_active)
                    .map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {dviBlocked && (
            <p
              role="alert"
              className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
            >
              {can("dvi.send")
                ? "Send the inspection from the Inspection tab before advancing this order."
                : "Ask the service advisor to publish the inspection before advancing this order."}
            </p>
          )}
          {startsLabor && (
            <div className="grid grid-cols-2 gap-3 rounded-md border border-primary/40 bg-primary/5 p-3">
              <p className="label-caps col-span-2">Assign work</p>
              <div>
                <Label>Technician *</Label>
                <Select value={tech} onValueChange={setTech} disabled={!can("ro.assign_bay")}>
                  <SelectTrigger
                    aria-label="Technician"
                    aria-invalid={!tech}
                    className={cn(!tech && "border-destructive")}
                  >
                    <SelectValue placeholder="Choose technician" />
                  </SelectTrigger>
                  <SelectContent>
                    {techOptions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.first_name} {s.last_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!tech && (
                  <p className="mt-1 text-xs text-destructive">
                    Ask an advisor to assign a technician before starting work.
                  </p>
                )}
              </div>
              <div>
                <Label>Bay</Label>
                <Select
                  value={bay}
                  onValueChange={setBay}
                  disabled={!baysEnabled || !can("ro.assign_bay")}
                >
                  <SelectTrigger aria-label="Bay">
                    <SelectValue placeholder={baysEnabled ? "Choose bay" : "Bays disabled"} />
                  </SelectTrigger>
                  <SelectContent>
                    {bays.map((b) => (
                      <SelectItem key={b.id} value={b.id} disabled={busyBays.has(b.id)}>
                        {b.name}
                        {busyBays.has(b.id) ? " (occupied)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          {failedCheck && (
            <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm">
              Quality control failed. Complete rework and record a fresh pass in Work &amp; QC
              before handover.
            </p>
          )}
          {needsQc && !failedCheck && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={qc_}
                onCheckedChange={(v) => setQc(v === true)}
                disabled={!can("qc.signoff")}
              />
              Quality control passed (road test complete)
            </label>
          )}
          {askEta && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Label htmlFor="eta">Promised pickup</Label>
                {eta && !isNaN(new Date(eta).getTime()) && (
                  <span className="text-[11px] font-mono text-primary font-semibold">
                    Target:{" "}
                    {new Date(eta).toLocaleString(undefined, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                )}
              </div>
              <Input
                id="eta"
                type="datetime-local"
                value={eta}
                onChange={(e) => setEta(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {order?.eta_due_at
                  ? `Leave blank to keep ${new Date(order.eta_due_at).toLocaleString()}.`
                  : "Leave blank to keep the pickup time unset."}
                {tgt.default_duration_minutes > 0 &&
                  ` Internal stage target: ${tgt.default_duration_minutes} min.`}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-muted-foreground mr-1">Presets:</span>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    now.setMinutes(now.getMinutes() + (tgt?.default_duration_minutes || 30));
                    setEta(toLocalDatetimeInput(now));
                  }}
                  className="min-h-11 rounded-md border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  +{tgt?.default_duration_minutes || 30} min
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    now.setHours(now.getHours() + 2);
                    setEta(toLocalDatetimeInput(now));
                  }}
                  className="min-h-11 rounded-md border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  +2 Hours
                </button>
                {new Date().getHours() < 17 && (
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      now.setHours(17, 0, 0, 0);
                      if (now.getTime() <= Date.now()) now.setDate(now.getDate() + 1);
                      setEta(toLocalDatetimeInput(now));
                    }}
                    className="min-h-11 rounded-md border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                  >
                    Today 5 PM
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    now.setDate(now.getDate() + 1);
                    now.setHours(17, 0, 0, 0);
                    setEta(toLocalDatetimeInput(now));
                  }}
                  className="min-h-11 rounded-md border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  Tomorrow 5 PM
                </button>
              </div>
            </div>
          )}
          <div>
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter className="shrink-0 gap-2 border-t bg-surface px-5 py-3 max-sm:grid max-sm:grid-cols-[auto_1fr] sm:space-x-0">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="h-auto min-h-12 whitespace-normal"
            onClick={submit}
            disabled={
              !tgt ||
              busy ||
              (needsVendor && !vendor) ||
              failedCheck ||
              (needsQc && !qc_) ||
              (startsLabor && !tech) ||
              dviBlocked
            }
          >
            Move to {tgt?.label ?? "…"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

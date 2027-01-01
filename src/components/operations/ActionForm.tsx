import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { operate } from "@/lib/operations";
import { useAuth } from "@/lib/auth-context";
import { queueInspection } from "@/lib/offline-inspections";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { parseAppError } from "@/lib/errors";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const confirmations: Record<string, string> = {
  task: "Repair task saved",
  qc: "Quality check recorded",
  clock_start: "Labor clock started",
  clock_stop: "Labor clock stopped",
  part_create: "Part requested",
  part_update: "Parts request updated",
  stock_adjust: "Stock updated",
  vendor: "Supplier added",
  invoice: "Invoice saved",
  invoice_void: "Invoice voided",
  payment_failed: "Failed payment attempt recorded",
  customer_email: "Customer email updated",
  reply: "Reply saved",
  followup: "Follow-up saved",
  followup_done: "Follow-up completed",
};
type WorkActionName =
  | "task"
  | "clock_start"
  | "clock_stop"
  | "part_create"
  | "part_update"
  | "invoice"
  | "payment"
  | "refund"
  | "invoice_void"
  | "payment_failed";

export function ActionButton({
  primary = false,
  action,
  orderId,
  data,
  children,
  disabled = false,
  onDone,
  className,
}: {
  primary?: boolean;
  action: string;
  orderId?: string | null;
  data?: Record<string, unknown>;
  children: ReactNode;
  disabled?: boolean;
  onDone?: () => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const { me } = useAuth();
  const actionRequest = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const actionRequestId = (
    actionName: string,
    targetOrder: string | null | undefined,
    payload?: Record<string, unknown>,
  ) => {
    const supplied = typeof payload?.requestId === "string" ? payload.requestId : undefined;
    if (supplied) return supplied;
    const fingerprint = JSON.stringify([actionName, targetOrder, payload ?? {}]);
    if (!actionRequest.current || actionRequest.current.fingerprint !== fingerprint)
      actionRequest.current = { fingerprint, requestId: crypto.randomUUID() };
    return actionRequest.current.requestId;
  };

  return (
    <Button
      size="sm"
      variant={primary ? "default" : "secondary"}
      aria-busy={busy}
      disabled={busy || disabled}
      className={cn(
        "min-h-11 rounded-xl text-sm font-semibold shadow-xs transition-all active:scale-95",
        className,
      )}
      onClick={async () => {
        setBusy(true);
        try {
          let queued = false;
          let queueDurability: "persistent" | "best-effort" | undefined;
          if (action === "stock_adjust") {
            const payload = data ?? {};
            const stock = {
              sku: String(payload.sku ?? "").trim(),
              title: String(payload.title ?? "").trim(),
              quantity: Number(payload.quantity),
              note: String(payload.note ?? "").trim(),
            };
            const requestId = actionRequestId(action, orderId, data);
            const queue = async () => {
              if (!me?.shop?.id)
                throw new Error("Reconnect to your workshop before queueing stock.");
              queueDurability = await queueInspection({
                id: `stock:${requestId}`,
                requestId,
                kind: "stock",
                userId: me.userId,
                shopId: me.shop.id,
                title: `Stock adjustment · ${stock.sku}`,
                createdAt: new Date().toISOString(),
                args: stock,
              });
              actionRequest.current = null;
              queued = true;
            };
            if (!navigator.onLine) await queue();
            else {
              try {
                const { error } = await supabase.rpc("adjust_stock_idempotent", {
                  p_request_id: requestId,
                  p_data: stock,
                });
                if (error) throw new Error(error.message);
                actionRequest.current = null;
              } catch (error) {
                if (!navigator.onLine) await queue();
                else throw error;
              }
            }
            if (queued)
              toast.message("Stock adjustment queued for sync", {
                description:
                  queueDurability === "persistent"
                    ? "Persistent browser storage is enabled. It will sync when connected."
                    : "Browser storage is best effort. Reconnect and sync soon to avoid losing this adjustment.",
              });
          } else if (action === "appointment" || action === "appointment_state") {
            const appointmentId = String(data?.id ?? "");
            if (!appointmentId) throw new Error("Appointment details are missing.");
            const requestId = actionRequestId(action, appointmentId, data);
            const queue = async () => {
              if (!me?.shop?.id)
                throw new Error(
                  "Reconnect to your workshop before queueing this appointment action.",
                );
              queueDurability = await queueInspection({
                id: `appointment-action:${requestId}`,
                requestId,
                kind: "appointment_action",
                appointmentId,
                action,
                data: data ?? {},
                userId: me.userId,
                shopId: me.shop.id,
                title:
                  action === "appointment"
                    ? "Appointment rescheduled"
                    : "Appointment status change",
                createdAt: new Date().toISOString(),
              });
              actionRequest.current = null;
              queued = true;
            };
            if (!navigator.onLine) await queue();
            else {
              try {
                const { error } = await supabase.rpc("appointment_action_idempotent", {
                  p_request_id: requestId,
                  p_appointment: appointmentId,
                  p_action: action,
                  p_data: data as Json,
                });
                if (error) throw new Error(parseAppError(error).message);
                actionRequest.current = null;
              } catch (error) {
                if (!navigator.onLine) await queue();
                else throw error;
              }
            }
            if (queued)
              toast.message("Appointment action queued for sync", {
                description:
                  queueDurability === "persistent"
                    ? "Persistent browser storage is enabled. It will sync when connected."
                    : "Browser storage is best effort. Reconnect and sync soon to avoid losing this action.",
              });
          } else if (
            [
              "task",
              "clock_start",
              "clock_stop",
              "part_create",
              "part_update",
              "invoice",
              "payment",
              "refund",
              "invoice_void",
              "payment_failed",
            ].includes(action) &&
            orderId
          ) {
            const requestId = actionRequestId(action, orderId, data);
            const workAction = {
              action: action as WorkActionName,
              orderId,
              data: data ?? {},
            };
            const queue = async () => {
              if (!me?.shop?.id)
                throw new Error("Reconnect to your workshop before queueing this action.");
              queueDurability = await queueInspection({
                id: `action:${requestId}`,
                requestId,
                kind: "work_action",
                userId: me.userId,
                shopId: me.shop.id,
                title:
                  action === "invoice"
                    ? "Invoice issue"
                    : ["payment", "refund", "invoice_void", "payment_failed"].includes(action)
                      ? "Invoice payment update"
                      : action === "task"
                        ? "Repair task change"
                        : action === "part_create"
                          ? `Part request · ${String(data?.title ?? "New part")}`
                          : action === "part_update"
                            ? "Parts request update"
                            : "Labor clock change",
                createdAt: new Date().toISOString(),
                args: workAction,
              });
              actionRequest.current = null;
              queued = true;
            };
            if (!navigator.onLine) await queue();
            else {
              try {
                const { error } =
                  action === "payment_failed"
                    ? await supabase.rpc("record_failed_payment_attempt", {
                        p_order: orderId,
                        p_invoice: String(data?.invoiceId ?? ""),
                        p_request_id: requestId,
                        p_amount_cents: Number(data?.amountCents ?? 0),
                        p_method: String(data?.method ?? ""),
                        p_reference: String(data?.reference ?? ""),
                        p_reason: String(data?.reason ?? ""),
                      })
                    : await supabase.rpc("operations_action_idempotent", {
                        p_request_id: requestId,
                        p_action: workAction.action,
                        p_order: orderId,
                        p_data: workAction.data as Json,
                      });
                if (error) throw new Error(parseAppError(error).message);
                actionRequest.current = null;
              } catch (error) {
                if (!navigator.onLine) await queue();
                else throw error;
              }
            }
            if (queued)
              toast.message(
                action === "invoice"
                  ? "Invoice queued for sync"
                  : ["payment", "refund", "invoice_void", "payment_failed"].includes(action)
                    ? "Billing action queued for sync"
                    : action.startsWith("part_")
                      ? "Parts change queued for sync"
                      : "Repair action queued for sync",
                {
                  description:
                    queueDurability === "persistent"
                      ? "Persistent browser storage is enabled. It will sync when connected."
                      : "Browser storage is best effort. Reconnect and sync soon to avoid losing this action.",
                },
              );
          } else await operate(action, orderId, data);
          onDone?.();
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["operations"] }),
            qc.invalidateQueries({ queryKey: ["history", orderId] }),
            qc.invalidateQueries({ queryKey: ["service-totals"] }),
            qc.invalidateQueries({ queryKey: ["board"] }),
            qc.invalidateQueries({ queryKey: ["order"] }),
            qc.invalidateQueries({ queryKey: ["dvi"] }),
            qc.invalidateQueries({ queryKey: ["staff"] }),
            qc.invalidateQueries({ queryKey: ["invites"] }),
            qc.invalidateQueries({ queryKey: ["reports"] }),
            qc.invalidateQueries({ queryKey: ["vendors"] }),
          ]);
          if (!queued) toast.success(confirmations[action] ?? "Saved");
        } catch (error) {
          if (action === "invoice")
            void qc.invalidateQueries({ queryKey: ["service-totals", orderId] });
          toast.error((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Saving…</span>
        </span>
      ) : (
        children
      )}
    </Button>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm">
      <span className="font-semibold text-foreground/90">{label}</span>
      {children}
    </label>
  );
}

export function Panel({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-4 rounded-xl bg-card shadow-raised p-4 sm:p-6", className)}>
      <div>
        <h2 className="font-display text-lg font-bold text-foreground">{title}</h2>
        {description && (
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

export const inputClass =
  "min-h-12 min-w-0 w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50 transition-all";

import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { transitionOrder } from "@/api/shop.functions";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import { queueInspection, type OfflineTransitionArgs } from "@/lib/offline-inspections";
import type { BoardOrder, Status } from "@/lib/shop-data";

function isTransportFailure(error: unknown) {
  const value = error as { name?: string; message?: string } | null;
  return (
    value?.name === "TypeError" ||
    /failed to fetch|fetch failed|network request failed|networkerror|load failed/i.test(
      value?.message ?? "",
    )
  );
}

export function transitionFields(order: BoardOrder | null, target: Status | undefined) {
  return {
    startsLabor: target?.status_code === "IN_LABOR",
    needsVendor: !!target?.requires_parts_vendor,
    failedCheck: order?.qc_status === "failed" && !!target?.is_terminal,
    needsQc:
      !!target?.requires_qc_signoff && !!target?.is_terminal && order?.qc_status !== "passed",
    askEta: target?.time_select_mode === 2 || target?.time_select_mode === 4,
  };
}

export function useOrderTransition() {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);

  async function submit(
    order: BoardOrder,
    tgt: Status,
    data: OfflineTransitionArgs,
    onDone?: () => void,
  ) {
    if (!order.id || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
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
        onDone?.();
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
          onDone?.();
          toast.message("Order changed. Review the refreshed order and select a stage again.");
        }
        return;
      }
      toast.success(`RO #${order.ro_number} → ${tgt.label}`, {
        description: can("messages.send")
          ? "Open the order’s Messages tab to share a WhatsApp update."
          : undefined,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["board"] }),
        qc.invalidateQueries({ queryKey: ["order", order.id] }),
      ]);
      if (tgt.status_code === "DVI_INSPECTION") {
        // Jump straight into the inspection screen; it opens on the Inspection tab.
        onDone?.();
        navigate({ to: "/ro/$orderId", params: { orderId: order.id } });
        return;
      }
      onDone?.();
    } catch (error) {
      toast.error(parseAppError(error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return { busy, submit };
}

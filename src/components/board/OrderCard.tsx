import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, Clock3, MessageCircle, Warehouse } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StageStrip } from "@/components/board/StageStrip";
import { etaState, formatDuration, formatPickupTime, useNow } from "@/lib/time";
import {
  customerLabel,
  vehicleLabel,
  type Bay,
  type BoardOrder,
  type Status,
} from "@/lib/shop-data";

const WAIT_LABEL: Record<string, string> = {
  waiting: "Waiting",
  dropoff: "Drop-off",
  shuttle: "Shuttle",
  loaner: "Loaner",
  tow: "Tow-in",
};
const DVI_LABEL: Record<string, string> = {
  not_started: "Inspection not started",
  in_progress: "Inspection in progress",
  sent: "Inspection shared",
  approved: "Decisions recorded",
};

export function OrderCard({
  order,
  bay,
  onMove,
  canMove,
  nextAction,
  stages,
  transitions,
}: {
  order: BoardOrder;
  bay?: Bay | undefined;
  onMove: (o: BoardOrder) => void;
  canMove: boolean;
  nextAction?: { label: string; tab: "inspection" | "parts" | "work" };
  stages: Status[];
  transitions?: { from: string; to: string }[];
}) {
  const now = useNow();
  const inStatus = order.status_updated_at
    ? (now - new Date(order.status_updated_at).getTime()) / 1000
    : 0;
  const eta = order.is_collected ? null : etaState(order.eta_due_at, now);
  const dviStatus = order.dvi_status ?? "not_started";
  if (!order.id) return null;

  const destination = { to: "/ro/$orderId", params: { orderId: order.id } } as const;
  const summary = {
    className:
      "board-dispatch-vehicle block min-w-0 space-y-1 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
    children: (
      <>
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 break-words text-base font-semibold sm:text-lg">
            {vehicleLabel(order) || "Vehicle details pending"}
          </h3>
          <ChevronRight
            size={16}
            className="shrink-0 text-muted-foreground"
            strokeWidth={1.5}
            aria-hidden
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground">
          <span>RO #{order.ro_number}</span>
          {order.license_plate && (
            <span className="max-w-full break-all border-s border-border ps-2 font-mono">
              {order.license_plate}
            </span>
          )}
          {order.is_collected && <span>Vehicle collected</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 break-words">{customerLabel(order)}</span>
          {order.whatsapp_opt_in && (
            <MessageCircle
              size={16}
              strokeWidth={1.5}
              className="text-muted-foreground"
              aria-label="WhatsApp opted in"
            />
          )}
        </div>
        {order.concern && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{order.concern}</p>
        )}
        <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {bay && (
            <span className="inline-flex items-center gap-1">
              <Warehouse size={16} strokeWidth={1.5} aria-hidden />
              {bay.name}
            </span>
          )}
          {WAIT_LABEL[order.wait_type ?? "dropoff"]}
          {!order.is_collected && (
            <span className="tabular-nums">{formatDuration(inStatus)} in stage</span>
          )}
        </footer>
      </>
    ),
  };

  return (
    <article className="board-order-card min-w-0 border border-border bg-card p-3 sm:p-4">
      <div className="board-dispatch-row grid min-w-0 items-start gap-x-3 gap-y-2">
        <Link {...destination} {...summary} />
        <div className="board-dispatch-pickup min-w-0">
          {eta && order.eta_due_at && (
            <div
              className={cn(
                "board-pickup flex items-center gap-1 bg-muted px-2 py-1 text-xs font-medium tabular-nums",
                eta.tone === "late"
                  ? "bg-destructive/8 text-destructive"
                  : eta.tone === "soon"
                    ? "bg-warning/8 text-warning"
                    : "text-foreground",
              )}
            >
              <Clock3
                size={14}
                className="hidden shrink-0 sm:block"
                strokeWidth={1.5}
                aria-hidden
              />
              <div>
                <time dateTime={order.eta_due_at} className="block font-semibold">
                  {formatPickupTime(order.eta_due_at, now)}
                </time>
                <p>Pickup {eta.label}</p>
              </div>
            </div>
          )}
        </div>
        <div className="board-dispatch-progress min-w-0">
          <StageStrip
            stages={stages}
            activeId={order.current_status_id}
            transitions={transitions}
          />
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-1 text-xs font-medium">
        <span
          className={cn(
            "min-w-0",
            nextAction ? "basis-full sm:basis-auto sm:flex-1" : "flex-1",
            dviStatus === "approved" ? "text-success" : "text-foreground",
          )}
        >
          {DVI_LABEL[dviStatus] ?? DVI_LABEL.not_started}
        </span>
        {nextAction && (
          <Link
            {...destination}
            search={{ tab: nextAction.tab }}
            className="inline-flex min-h-11 min-w-0 flex-1 items-center rounded-md py-1 text-sm font-medium text-primary underline-offset-4 hover:underline sm:flex-none"
          >
            {nextAction.label}
          </Link>
        )}
        {canMove && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto min-h-11 shrink-0 rounded-lg shadow-none"
            onClick={() => onMove(order)}
            aria-label={`Move RO ${order.ro_number}`}
          >
            Move <ArrowRight strokeWidth={1.5} aria-hidden />
          </Button>
        )}
      </div>
    </article>
  );
}

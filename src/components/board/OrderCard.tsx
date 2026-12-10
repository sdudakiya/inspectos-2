import { Link } from "@tanstack/react-router";
import { ArrowRight, Car, ClipboardCheck, MessageCircle, Timer, Warehouse } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { etaState, formatDuration, useNow } from "@/lib/time";
import { customerLabel, vehicleLabel, type Bay, type BoardOrder } from "@/lib/shop-data";

const WAIT_LABEL: Record<string, string> = {
  waiting: "Waiting",
  dropoff: "Drop-off",
  shuttle: "Shuttle",
  loaner: "Loaner",
  tow: "Tow-in",
};

const DVI_LABEL: Record<string, string> = {
  not_started: "DVI Pending",
  in_progress: "DVI In progress",
  sent: "DVI Shared",
  approved: "DVI Approved",
};

export function OrderCard({
  order,
  bay,
  onMove,
  canMove,
  nextAction,
}: {
  order: BoardOrder;
  bay?: Bay | undefined;
  onMove: (o: BoardOrder) => void;
  canMove: boolean;
  nextAction?: { label: string; tab: "inspection" | "parts" | "work" };
}) {
  const now = useNow();
  const inStatus = order.status_updated_at
    ? (now - new Date(order.status_updated_at).getTime()) / 1000
    : 0;
  const eta = etaState(order.eta_due_at, now);
  const dviStatus = order.dvi_status ?? "not_started";
  if (!order.id) return null;

  return (
    <article className="workshop-card group relative rounded-lg border border-border p-4 transition-colors duration-150">
      <Link to="/ro/$orderId" params={{ orderId: order.id }} className="block">
        {/* Header: RO Badge + Wait Type Pill */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col items-start gap-1.5">
            <span className="inline-flex items-center font-mono text-xs font-medium text-muted-foreground">
              RO #{order.ro_number}
            </span>
            <span className="text-sm font-semibold leading-snug text-foreground break-words">
              {customerLabel(order)}
            </span>
          </div>
          <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
            {WAIT_LABEL[order.wait_type ?? "dropoff"]}
          </span>
        </div>

        {/* Vehicle row */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Car className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80" />
          <span className="truncate font-medium text-foreground/90">{vehicleLabel(order)}</span>
          {order.license_plate && (
            <span className="rounded bg-muted/80 px-1.5 py-0.5 font-mono text-xs text-foreground/80">
              {order.license_plate}
            </span>
          )}
        </div>

        {/* Customer concern */}
        {order.concern && (
          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {order.concern}
          </p>
        )}

        {/* Chips row */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-2 py-0.5 font-mono text-muted-foreground">
            <Timer className="h-3 w-3 text-muted-foreground" />
            {formatDuration(inStatus)}
          </span>

          {eta && (
            <span
              className={cn(
                "inline-flex items-center rounded-md px-2 py-0.5 font-mono font-medium text-xs",
                eta.tone === "late" &&
                  "bg-destructive/15 text-destructive border border-destructive/30",
                eta.tone === "soon" && "bg-warning/15 text-warning border border-warning/30",
                eta.tone === "ok" && "bg-muted/70 text-muted-foreground",
              )}
            >
              {eta.label}
            </span>
          )}

          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium",
              dviStatus === "approved"
                ? "bg-success/15 text-success border border-success/30"
                : dviStatus === "sent"
                  ? "bg-info/15 text-info border border-info/30"
                  : "bg-muted text-muted-foreground",
            )}
          >
            <ClipboardCheck className="h-3 w-3" />
            {DVI_LABEL[dviStatus] ?? DVI_LABEL.not_started}
          </span>

          {bay && (
            <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-2 py-0.5 text-xs text-muted-foreground">
              <Warehouse className="h-3 w-3" />
              {bay.name}
            </span>
          )}

          {order.whatsapp_opt_in && (
            <span
              title="WhatsApp opted in"
              className="inline-flex items-center rounded-md bg-success/15 p-1 text-success"
            >
              <MessageCircle className="h-3.5 w-3.5" />
            </span>
          )}
        </div>
      </Link>

      {(nextAction || canMove) && (
        <div className="mt-3 flex flex-col gap-1 border-t border-border pt-2">
          {nextAction && (
            <Link
              to="/ro/$orderId"
              params={{ orderId: order.id }}
              search={{ tab: nextAction.tab }}
              className="inline-flex min-h-10 items-center justify-between gap-2 rounded-md px-1 text-xs font-medium text-primary hover:underline"
            >
              {nextAction.label}
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </Link>
          )}
          {canMove && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onMove(order)}
              className="min-h-10 w-full justify-between px-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              aria-label={`Move RO ${order.ro_number}`}
            >
              Update status
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

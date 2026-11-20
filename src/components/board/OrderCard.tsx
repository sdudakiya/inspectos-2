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
    <div
      className={cn(
        "group relative rounded-xl border border-border/60 glass p-3.5 shadow-glass transition-all duration-200 hover:border-primary/40 hover:shadow-glow-primary/20",
        eta?.tone === "late" && "border-destructive/60 bg-destructive/5",
      )}
    >
      <Link to="/ro/$orderId" params={{ orderId: order.id }} className="block">
        {/* Header: RO Badge + Wait Type Pill */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
              RO #{order.ro_number}
            </span>
            <span className="font-semibold text-sm leading-tight text-foreground">
              {customerLabel(order)}
            </span>
          </div>
          <span className="shrink-0 rounded-full bg-secondary/15 border border-secondary/30 px-2 py-0.5 text-xs font-medium text-secondary">
            {WAIT_LABEL[order.wait_type ?? "dropoff"]}
          </span>
        </div>

        {/* Vehicle row */}
        <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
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
          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground/90">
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
                  : "bg-warning/15 text-warning border border-warning/30",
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

      {/* Move action button - always visible on touch / accessible */}
      {nextAction && (
        <Link
          to="/ro/$orderId"
          params={{ orderId: order.id }}
          search={{ tab: nextAction.tab }}
          className="mt-2 inline-flex rounded-md px-2 py-1 text-xs font-medium text-primary hover:underline"
        >
          {nextAction.label}
        </Link>
      )}

      {canMove && (
        <Button
          variant="secondary"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            onMove(order);
          }}
          className="mt-2.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-border/40 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary sm:absolute sm:bottom-2 sm:right-2 sm:mt-0 sm:h-7 sm:w-7 sm:p-0 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
          aria-label={`Move RO ${order.ro_number}`}
        >
          <span className="sm:hidden">Update status</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}

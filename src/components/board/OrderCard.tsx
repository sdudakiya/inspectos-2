import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, Clock3, MessageCircle, Warehouse } from "lucide-react";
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
  const eta = order.is_collected ? null : etaState(order.eta_due_at, now);
  const dviStatus = order.dvi_status ?? "not_started";
  if (!order.id) return null;

  const destination = { to: "/ro/$orderId", params: { orderId: order.id } } as const;
  const summary = {
    className:
      "block min-w-0 flex-1 space-y-1 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:space-y-2",
    children: (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold text-muted-foreground">
            RO #{order.ro_number}
          </span>
          {order.is_collected && (
            <span className="text-xs text-muted-foreground">Vehicle collected</span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 break-words text-base font-semibold">
            {vehicleLabel(order) || "Vehicle details pending"}
          </h3>
          <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {order.license_plate && (
            <span className="max-w-full break-all rounded border border-border bg-muted px-2 py-0.5 font-mono text-xs font-medium">
              {order.license_plate}
            </span>
          )}
          <span className="min-w-0 break-words">{customerLabel(order)}</span>
          {order.whatsapp_opt_in && (
            <MessageCircle
              size={16}
              className="text-muted-foreground"
              aria-label="WhatsApp opted in"
            />
          )}
        </div>
        {eta && (
          <p
            className={cn(
              "flex items-center gap-2 text-sm font-medium tabular-nums",
              eta.tone === "late"
                ? "text-destructive"
                : eta.tone === "soon"
                  ? "text-warning"
                  : "text-foreground",
            )}
          >
            <Clock3 size={16} className="shrink-0" />
            Pickup {eta.label}
          </p>
        )}
        {order.concern && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{order.concern}</p>
        )}
        <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {bay && (
            <span className="inline-flex items-center gap-1">
              <Warehouse size={16} />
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
    <article className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 sm:p-4">
      <Link {...destination} {...summary} />

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-2 text-xs font-medium">
        <span
          className={cn(
            "min-w-0",
            nextAction ? "basis-full" : "flex-1",
            dviStatus === "approved" ? "text-success" : "text-foreground",
          )}
        >
          {DVI_LABEL[dviStatus] ?? DVI_LABEL.not_started}
        </span>
        {nextAction && (
          <Link
            {...destination}
            search={{ tab: nextAction.tab }}
            className="inline-flex min-h-11 min-w-0 flex-1 items-center rounded-md py-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {nextAction.label}
          </Link>
        )}
        {canMove && (
          <Button
            size="sm"
            variant="secondary"
            className="ml-auto shrink-0"
            onClick={() => onMove(order)}
            aria-label={`Move RO ${order.ro_number}`}
          >
            Move <ArrowRight />
          </Button>
        )}
      </div>
    </article>
  );
}

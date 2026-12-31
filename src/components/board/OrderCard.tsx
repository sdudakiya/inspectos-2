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
    className: "card-link block flex-1",
    children: (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold text-muted-foreground">
            RO #{order.ro_number}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 text-xs font-semibold",
              eta?.tone === "late"
                ? "text-destructive"
                : eta?.tone === "soon"
                  ? "text-warning"
                  : "text-muted-foreground",
            )}
          >
            {order.is_collected ? (
              "Vehicle collected"
            ) : (
              <>
                <Clock3 size={14} />
                {formatDuration(inStatus)}
                {eta && " · " + eta.label}
              </>
            )}
          </span>
        </div>
        <div className="car-name flex items-center justify-between gap-3">
          <h3 className="text-xl font-bold">{vehicleLabel(order) || "Vehicle details pending"}</h3>
          <ChevronRight size={20} className="shrink-0 text-primary" />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
          {order.license_plate && <span className="plate">{order.license_plate}</span>}
          {customerLabel(order)}
          {order.whatsapp_opt_in && (
            <MessageCircle size={15} className="text-success" aria-label="WhatsApp opted in" />
          )}
        </div>
        {order.concern && (
          <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{order.concern}</p>
        )}
        <footer className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-muted-foreground">
          {bay && (
            <span className="inline-flex items-center gap-1">
              <Warehouse size={14} />
              {bay.name}
            </span>
          )}
          {WAIT_LABEL[order.wait_type ?? "dropoff"]}
        </footer>
      </>
    ),
  };

  return (
    <article
      className={cn(
        "vehicle-card ticket flex flex-col gap-3",
        eta?.tone === "late" && "ring-1 ring-destructive/45",
      )}
    >
      <Link {...destination} {...summary} />
      {nextAction && (
        <Link
          {...destination}
          search={{ tab: nextAction.tab }}
          className="inline-flex items-center min-h-11 rounded-md px-2 py-1 text-sm font-medium text-primary hover:underline"
        >
          {nextAction.label}
        </Link>
      )}

      <div className="flex min-h-11 items-center justify-between gap-2 border-t pt-2 text-[13px] font-semibold">
        <span className={dviStatus === "approved" ? "text-success" : "text-foreground"}>
          {DVI_LABEL[dviStatus] ?? DVI_LABEL.not_started}
        </span>
        {canMove && (
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0"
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

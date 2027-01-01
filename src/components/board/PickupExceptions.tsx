import { Link } from "@tanstack/react-router";
import { Clock3 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { vehicleLabel, type BoardPickupOrder } from "@/lib/shop-data";
import { etaState, formatPickupTime, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

export function PickupExceptions({
  orders,
  pending,
  failed,
  retry,
}: {
  orders: BoardPickupOrder[];
  pending: boolean;
  failed: boolean;
  retry: () => void;
}) {
  const now = useNow();
  const [expanded, setExpanded] = useState(false);
  const exceptions = orders.flatMap((order) => {
    const eta = etaState(order.eta_due_at, now);
    if (!order.id || !order.eta_due_at || !eta || eta.tone === "ok") return [];
    return [{ order, id: order.id, eta, due: order.eta_due_at }];
  });
  return (
    <section
      aria-labelledby="pickup-exceptions-title"
      className="board-pickup-exceptions space-y-2 rounded-xl border border-s-[3px] p-3"
    >
      <header className="flex flex-wrap items-center justify-between gap-1.5">
        <h2 id="pickup-exceptions-title" className="flex items-center gap-2 font-semibold">
          <Clock3 className="size-4 shrink-0 text-destructive" strokeWidth={1.75} aria-hidden />
          Pickup exceptions
        </h2>
        {!pending && (!failed || exceptions.length > 0) && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {exceptions.length} to review
          </span>
        )}
      </header>
      {pending && (
        <p role="status" className="text-xs text-muted-foreground">
          Checking promised pickups…
        </p>
      )}
      {failed && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <p role="status">Pickup exceptions could not be refreshed.</p>
          <Button variant="outline" size="sm" onClick={retry}>
            Retry pickups
          </Button>
        </div>
      )}
      {!pending && !failed && exceptions.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No late pickups or pickups due within 15 minutes.
        </p>
      )}
      {exceptions.length > 0 && (
        <div id="pickup-exceptions-list" className="grid gap-2 sm:grid-cols-2">
          {(expanded ? exceptions : exceptions.slice(0, 4)).map(({ order, id, eta, due }) => (
            <Link
              key={id}
              to="/ro/$orderId"
              params={{ orderId: id }}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-lg border border-border bg-card p-2.5 text-sm transition-colors hover:border-destructive/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="font-semibold break-words">{vehicleLabel(order) || "Vehicle"}</span>
              <time dateTime={due} className="text-end text-xs font-semibold tabular-nums">
                {formatPickupTime(due, now)}
              </time>
              <span className="text-xs text-muted-foreground">RO #{order.ro_number}</span>
              <span
                className={cn(
                  "text-end text-xs font-semibold tabular-nums",
                  eta.tone === "late" ? "text-destructive" : "text-warning",
                )}
              >
                {eta.label}
              </span>
            </Link>
          ))}
        </div>
      )}
      {exceptions.length > 4 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={expanded}
          aria-controls="pickup-exceptions-list"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer pickups" : "Show all pickups"}
        </Button>
      )}
    </section>
  );
}

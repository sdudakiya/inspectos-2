import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Car,
  Check,
  ClipboardCheck,
  MessageCircle,
  Timer,
  Warehouse,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { etaState, formatDuration, useNow } from "@/lib/time";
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
  not_started: "DVI Not sent",
  in_progress: "DVI In progress",
  sent: "DVI Sent",
  approved: "DVI Approved",
};

export function OrderCard({
  order,
  bay,
  statuses,
  isMoving = false,
  onSelectStage,
  onMove,
  canMove,
}: {
  order: BoardOrder;
  bay?: Bay | undefined;
  statuses?: Status[];
  isMoving?: boolean;
  onSelectStage: (order: BoardOrder, status: Status) => void;
  onMove: (o: BoardOrder) => void;
  canMove: boolean;
}) {
  const now = useNow();
  const inStatus = order.status_updated_at
    ? (now - new Date(order.status_updated_at).getTime()) / 1000
    : 0;
  const eta = etaState(order.eta_due_at, now);
  const dviStatus = order.dvi_status ?? "not_started";
  const currentStageIndex =
    statuses?.findIndex((status) => status.id === order.current_status_id) ?? -1;
  const currentStage = currentStageIndex >= 0 ? statuses?.[currentStageIndex] : undefined;
  const nextStage = currentStageIndex >= 0 ? statuses?.[currentStageIndex + 1] : undefined;
  if (!order.id) return null;

  return (
    <div
      className={cn(
        "group relative rounded-md border bg-card p-3 shadow-raised transition-colors hover:border-primary/50",
        eta?.tone === "late" && "border-destructive/60",
      )}
    >
      <Link to="/ro/$orderId" params={{ orderId: order.id }} className="block">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-mono text-xs font-bold text-primary">RO #{order.ro_number}</div>
            <div className="mt-0.5 font-medium leading-tight">{customerLabel(order)}</div>
          </div>
          <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-secondary-foreground">
            {WAIT_LABEL[order.wait_type ?? "dropoff"]}
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
          <Car className="h-3.5 w-3.5" />
          <span className="truncate">{vehicleLabel(order)}</span>
          {order.license_plate && (
            <span className="font-mono text-[11px]">· {order.license_plate}</span>
          )}
        </div>
        {order.concern && (
          <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{order.concern}</p>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono">
            <Timer className="h-3 w-3" />
            {formatDuration(inStatus)}
          </span>
          {eta && (
            <span
              className={cn(
                "rounded px-1.5 py-0.5 font-mono",
                eta.tone === "late" && "bg-destructive/20 text-destructive",
                eta.tone === "soon" && "bg-warning/20 text-warning",
                eta.tone === "ok" && "bg-muted text-muted-foreground",
              )}
            >
              {eta.label}
            </span>
          )}
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5",
              dviStatus === "approved"
                ? "bg-success/20 text-success"
                : dviStatus === "sent"
                  ? "bg-info/20 text-info"
                  : "bg-warning/20 text-warning",
            )}
          >
            <ClipboardCheck className="h-3 w-3" />
            {DVI_LABEL[dviStatus] ?? DVI_LABEL.not_started}
          </span>
          {bay && (
            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5">
              <Warehouse className="h-3 w-3" />
              {bay.name}
            </span>
          )}
          {order.whatsapp_opt_in && (
            <MessageCircle className="h-3 w-3 text-success" aria-label="WhatsApp opted in" />
          )}
        </div>
      </Link>
      {statuses && statuses.length > 0 && (
        <div className="mt-3 border-t pt-3 md:hidden">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="label-caps">
              {isMoving ? "Updating status…" : "Repair progress"}
            </span>
            {currentStage && (
              <span
                className="truncate text-xs font-medium"
                style={{ color: currentStage.color_hex }}
              >
                {currentStage.label}
              </span>
            )}
          </div>
          <div
            role="group"
            className="-mx-3 overflow-x-auto overscroll-x-contain px-3 pb-2"
            aria-label={
              currentStage ? `Current stage: ${currentStage.label}` : "Repair order stages"
            }
          >
            <ol className="flex min-w-max items-stretch py-1">
              {statuses.map((status, index) => {
                const isCurrent = index === currentStageIndex;
                const isComplete = currentStageIndex >= 0 && index < currentStageIndex;
                return (
                  <li
                    key={status.id}
                    className={cn("relative w-24 shrink-0", index > 0 && "-ml-3")}
                    style={{ zIndex: isCurrent ? statuses.length + 1 : index }}
                  >
                    <button
                      type="button"
                      disabled={isCurrent || isMoving || !canMove}
                      aria-current={isCurrent ? "step" : undefined}
                      aria-label={`${status.label}, ${
                        isCurrent
                          ? "current stage"
                          : isComplete
                            ? "previous stage"
                            : "move to this stage"
                      }`}
                      title={
                        isCurrent ? `${status.label} — current stage` : `Move to ${status.label}`
                      }
                      onClick={() => onSelectStage(order, status)}
                      className={cn(
                        "flex min-h-12 w-full items-center justify-center px-4 text-center text-[10px] font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isComplete && "bg-success text-success-foreground",
                        !isComplete &&
                          !isCurrent &&
                          status.is_terminal &&
                          "bg-muted text-muted-foreground",
                        !isComplete &&
                          !isCurrent &&
                          !status.is_terminal &&
                          "bg-sidebar-accent text-sidebar-foreground",
                        isCurrent && "text-white",
                        !isCurrent && canMove && "hover:brightness-110",
                        (isCurrent || isMoving || !canMove) && "cursor-default",
                      )}
                      style={{
                        clipPath:
                          index === 0
                            ? "polygon(0 0, calc(100% - 0.75rem) 0, 100% 50%, calc(100% - 0.75rem) 100%, 0 100%)"
                            : "polygon(0 0, calc(100% - 0.75rem) 0, 100% 50%, calc(100% - 0.75rem) 100%, 0 100%, 0.75rem 50%)",
                        backgroundColor: isCurrent ? status.color_hex : undefined,
                      }}
                    >
                      {isComplete ? (
                        <Check aria-hidden="true" className="h-4 w-4" />
                      ) : (
                        status.label
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
          {canMove && nextStage && (
            <Button
              type="button"
              className="min-h-11 w-full"
              disabled={isMoving}
              onClick={() => onSelectStage(order, nextStage)}
            >
              {isMoving ? "Updating…" : "Mark Status as Complete"}
            </Button>
          )}
        </div>
      )}
      {canMove && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onMove(order)}
          className="hidden min-h-11 w-full items-center justify-center gap-2 rounded p-1 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground md:absolute md:bottom-2 md:right-2 md:flex md:h-6 md:min-h-0 md:w-6 md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100"
          aria-label={`Move RO ${order.ro_number}`}
        >
          <ArrowRight className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

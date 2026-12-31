import { memo } from "react";
import { Link } from "@tanstack/react-router";
import { Calendar, Clock, MapPin, Phone, LogIn, ChevronRight, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Row } from "@/lib/operations";
import { cn } from "@/lib/utils";

interface AppointmentCardProps {
  appointment: Row<"appointments">;
  bayName?: string;
  onCheckIn: (appointment: Row<"appointments">) => void;
  canCheckIn?: boolean;
}

export const AppointmentCard = memo(function AppointmentCard({
  appointment: a,
  bayName,
  onCheckIn,
  canCheckIn = true,
}: AppointmentCardProps) {
  const startDate = new Date(a.starts_at);
  const endDate = new Date(a.promised_pickup_at ?? a.ends_at);
  const now = Date.now();
  const isPast = startDate.getTime() < now;
  const isToday = startDate.toDateString() === new Date().toDateString();

  const formattedStart = startDate.toLocaleString(undefined, {
    weekday: isToday ? undefined : "short",
    month: isToday ? undefined : "short",
    day: isToday ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const formattedEnd = endDate.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <article className="arrival group relative rounded-xl border border-primary/30 bg-card/60 p-3 shadow-glass transition-all hover:border-primary/60 hover:bg-card/80 hover:shadow-glow-primary/10">
      {/* Top badges row */}
      <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-border/40">
        <span className="inline-flex items-center gap-1 rounded-md bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
          <Calendar className="h-3 w-3" />
          Appointment
        </span>

        <span
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
            a.state === "arrived"
              ? "bg-secondary/20 text-foreground border border-secondary/40"
              : "bg-accent text-muted-foreground",
          )}
        >
          {a.state === "arrived" ? "Arrived" : a.kind === "collection" ? "Collection" : "Drop-off"}
        </span>
      </div>

      {/* Title & Contact */}
      <div className="pt-2.5 pb-1 space-y-1">
        <h3 className="font-display text-sm font-bold text-foreground leading-tight group-hover:text-primary transition-colors">
          {a.title}
        </h3>

        {a.phone && (
          <a
            href={`tel:${a.phone}`}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground font-mono transition-colors"
          >
            <Phone className="h-3 w-3 text-primary/70" />
            {a.phone}
          </a>
        )}
      </div>

      {/* Timing details */}
      <div className="space-y-1 py-1.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-primary shrink-0" />
          <span className="font-medium text-foreground">
            {isToday ? `Today at ${formattedStart}` : formattedStart}
          </span>
          {isPast && a.state === "booked" && (
            <span className="text-xs font-semibold text-warning">· Past due</span>
          )}
        </div>

        {a.promised_pickup_at && (
          <div className="text-[11px] text-muted-foreground pl-5">
            Promised pickup:{" "}
            <strong className="text-foreground/90 font-mono">{formattedEnd}</strong>
          </div>
        )}

        {bayName && (
          <div className="flex items-center gap-1.5 pl-0.5 text-[11px]">
            <MapPin className="h-3.5 w-3.5 text-foreground shrink-0" />
            <span className="font-medium text-foreground">{bayName}</span>
          </div>
        )}
      </div>

      {/* Note preview if any */}
      {a.note && (
        <p className="line-clamp-2 rounded-lg bg-surface/60 p-2 text-[11px] text-muted-foreground leading-relaxed border border-border/30">
          {a.note}
        </p>
      )}

      {/* Actions row */}
      <div className="mt-2.5 pt-2 border-t border-border/40 flex items-center justify-between gap-2">
        <Link
          to="/schedule"
          className="min-h-11 text-xs font-semibold text-muted-foreground hover:text-primary flex items-center gap-0.5 transition-colors"
        >
          View schedule
          <ChevronRight className="h-3 w-3" />
        </Link>

        {canCheckIn && (
          <Button
            size="sm"
            onClick={() => onCheckIn(a)}
            className="min-h-11 text-xs font-semibold gap-1 bg-primary text-primary-foreground shadow-glow-primary/40 hover:bg-primary/90"
          >
            <LogIn className="h-3 w-3" />
            Check in
          </Button>
        )}
      </div>
    </article>
  );
});

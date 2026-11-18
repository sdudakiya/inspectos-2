import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery, localInput, type Row } from "@/lib/operations";
import { boardQuery, baysQuery, customerLabel, type Bay } from "@/lib/shop-data";
import { ActionButton, Field, Panel, inputClass } from "@/components/operations/ActionForm";
import {
  Calendar as CalendarIcon,
  Clock,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  User,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/schedule")({
  head: () => ({ meta: [{ title: "Appointments — ClaritAuto" }] }),
  component: Schedule,
});

function Schedule() {
  const { me, can } = useAuth();
  const appointments = useQuery(operationsQuery("appointments", me?.shop?.id));
  const orders = useQuery(boardQuery);
  const bays = useQuery(baysQuery);

  const [day, setDay] = useState(localInput(new Date()).slice(0, 10));
  const [title, setTitle] = useState("");
  const [phone, setPhone] = useState("");
  const [kind, setKind] = useState("service");
  const [orderId, setOrder] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [bayId, setBay] = useState("");
  const [note, setNote] = useState("");
  const [showBooking, setShowBooking] = useState(false);

  const list =
    appointments.data
      ?.filter((a) => localInput(new Date(a.starts_at)).slice(0, 10) === day)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at)) ?? [];

  const todayStr = localInput(new Date()).slice(0, 10);
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowStr = localInput(tomorrowDate).slice(0, 10);

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 pb-20 animate-fade-in">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <p className="label-caps text-primary">Floor Planning & Handoffs</p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Appointments & Schedule
          </h1>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Scheduled customer arrivals, drop-offs, and vehicle collections ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
          </p>
        </div>

        {can("ro.create") && (
          <Button
            onClick={() => setShowBooking((v) => !v)}
            className="h-9 gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-glow-primary transition-all active:scale-95"
          >
            <Plus className="h-4 w-4" />
            <span>{showBooking ? "Hide Booking Form" : "Book Appointment"}</span>
          </Button>
        )}
      </div>

      {/* ── Date Navigator & Quick Day Chips ── */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-border/60 glass p-3 shadow-glass">
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4 text-primary shrink-0" />
          <input
            className="h-8 rounded-lg border border-border/50 bg-card/60 px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-mono"
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setDay(todayStr)}
            className={cn(
              "rounded-lg px-2.5 py-1 text-xs font-semibold transition-all",
              day === todayStr
                ? "bg-primary text-primary-foreground shadow-xs"
                : "border border-border/40 bg-card/40 text-muted-foreground hover:text-foreground",
            )}
          >
            Today
          </button>
          <button
            onClick={() => setDay(tomorrowStr)}
            className={cn(
              "rounded-lg px-2.5 py-1 text-xs font-semibold transition-all",
              day === tomorrowStr
                ? "bg-primary text-primary-foreground shadow-xs"
                : "border border-border/40 bg-card/40 text-muted-foreground hover:text-foreground",
            )}
          >
            Tomorrow
          </button>
        </div>

        <span className="ml-auto text-xs font-mono text-muted-foreground">
          {list.length} booked for {new Date(day + "T00:00:00").toLocaleDateString(undefined, { month: 'short', day: 'numeric', weekday: 'short' })}
        </span>
      </div>

      {/* ── New Appointment Form (Collapsible/Conditional) ── */}
      {showBooking && can("ro.create") && (
        <Panel
          title="Book New Appointment"
          description="Create a confirmed drop-off slot or schedule a vehicle collection."
          className="border-primary/40 animate-slide-down"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Customer / Vehicle Name">
              <input
                className={inputClass}
                placeholder="e.g. John Doe (BMW X5)"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>

            <Field label="Contact Phone">
              <input
                className={inputClass}
                placeholder="+1 555-0100"
                value={phone}
                maxLength={30}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>

            <Field label="Visit Type">
              <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="service">Service Drop-off</option>
                <option value="collection">Vehicle Collection / Pickup</option>
              </select>
            </Field>

            <Field label="Linked Repair Order">
              <select
                className={inputClass}
                value={orderId}
                onChange={(e) => setOrder(e.target.value)}
              >
                <option value="">New / Standalone visit</option>
                {orders.data?.map((o) => (
                  <option key={o.id} value={o.id!}>
                    #{o.ro_number} · {customerLabel(o)}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Start Time">
              <input
                className={inputClass}
                type="datetime-local"
                value={starts}
                onChange={(e) => setStarts(e.target.value)}
              />
            </Field>

            <Field label="End Time">
              <input
                className={inputClass}
                type="datetime-local"
                value={ends}
                onChange={(e) => setEnds(e.target.value)}
              />
            </Field>

            <Field label="Reserved Bay (Optional)">
              <select className={inputClass} value={bayId} onChange={(e) => setBay(e.target.value)}>
                <option value="">Unassigned</option>
                {bays.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Visit Note">
              <input
                className={inputClass}
                placeholder="Specific customer requests or instructions"
                value={note}
                maxLength={1000}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowBooking(false)}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <ActionButton
              action="appointment"
              orderId={orderId || null}
              data={{
                title,
                phone,
                kind,
                startsAt: starts ? new Date(starts).toISOString() : null,
                endsAt: ends ? new Date(ends).toISOString() : null,
                bayId,
                note,
              }}
              disabled={
                !title.trim() ||
                phone.length < 5 ||
                !starts ||
                !ends ||
                (kind === "collection" && !orderId)
              }
              onDone={() => {
                setTitle("");
                setPhone("");
                setShowBooking(false);
                if (starts) setDay(starts.slice(0, 10));
              }}
            >
              Confirm Booking
            </ActionButton>
          </div>
        </Panel>
      )}

      {/* ── Appointment List ── */}
      {appointments.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
          <span>Appointments could not be refreshed.</span>
          <Button size="sm" variant="secondary" onClick={() => void appointments.refetch()}>
            <RefreshCw className="mr-1.5 h-3 w-3" /> Retry
          </Button>
        </div>
      ) : appointments.isPending ? (
        <div className="space-y-3">
          <div className="h-28 rounded-2xl bg-card/40 animate-pulse" />
          <div className="h-28 rounded-2xl bg-card/40 animate-pulse" />
        </div>
      ) : !list.length ? (
        <div className="rounded-2xl border border-dashed border-border/60 glass p-12 text-center text-xs text-muted-foreground">
          No appointments scheduled for this date.
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((a) => (
            <AppointmentCard
              key={a.id}
              appointment={a}
              editable={can("ro.create")}
              bays={bays.data ?? []}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function AppointmentCard({
  appointment: a,
  editable,
  bays,
}: {
  appointment: Row<"appointments">;
  editable: boolean;
  bays: Bay[];
}) {
  const [reschedule, setReschedule] = useState(false);
  const [starts, setStarts] = useState(localInput(new Date(a.starts_at)));
  const [ends, setEnds] = useState(localInput(new Date(a.ends_at)));

  const bayName = bays.find((b) => b.id === a.bay_id)?.name;
  const startTime = new Date(a.starts_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const endTime = new Date(a.ends_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const stateColors: Record<string, string> = {
    booked: "bg-secondary/15 text-secondary border-secondary/30",
    arrived: "bg-primary/15 text-primary border-primary/30",
    completed: "bg-success/15 text-success border-success/30",
    no_show: "bg-destructive/15 text-destructive border-destructive/30",
    cancelled: "bg-muted text-muted-foreground border-border/40",
  };

  return (
    <article className="rounded-2xl border border-border/50 glass p-4 shadow-glass transition-all hover:border-primary/40 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-bold text-foreground">{a.title}</h3>
            <span
              className={cn(
                "rounded-full border px-2.5 py-0.5 font-semibold text-xs capitalize",
                stateColors[a.state] ?? "bg-card text-foreground",
              )}
            >
              {a.state.replace("_", " ")}
            </span>
            <span className="rounded-md bg-accent/60 px-2 py-0.5 text-xs font-medium text-foreground capitalize">
              {a.kind}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1 font-mono">
              <Clock className="h-3.5 w-3.5 text-primary" />
              {startTime} – {endTime}
            </span>

            {bayName && (
              <span className="flex items-center gap-1 font-medium">
                <MapPin className="h-3.5 w-3.5 text-secondary" />
                {bayName}
              </span>
            )}

            {a.phone && (
              <span className="flex items-center gap-1">
                <Phone className="h-3 w-3" />
                {a.phone}
              </span>
            )}
          </div>
        </div>

        {/* State Transition Action Buttons */}
        {editable && ["booked", "arrived"].includes(a.state) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 sm:pt-0">
            {(a.state === "booked"
              ? ["arrived", "no_show", "cancelled"]
              : ["completed", "cancelled"]
            ).map((state) => (
              <ActionButton
                key={state}
                action="appointment_state"
                data={{ id: a.id, state }}
                className="capitalize text-xs h-7 px-2.5"
              >
                {state.replace("_", " ")}
              </ActionButton>
            ))}
            {a.state === "booked" && (
              <button
                className="px-2 text-xs font-semibold text-primary underline"
                onClick={() => setReschedule(!reschedule)}
              >
                {reschedule ? "Cancel" : "Reschedule"}
              </button>
            )}
          </div>
        )}
      </div>

      {a.note && (
        <p className="rounded-xl border border-border/30 bg-card/40 p-2.5 text-xs text-muted-foreground leading-relaxed">
          {a.note}
        </p>
      )}

      {/* Reschedule Inline Form */}
      {reschedule && (
        <div className="grid gap-3 sm:grid-cols-2 rounded-xl border border-primary/30 bg-card/60 p-3.5 animate-slide-down">
          <Field label="New Start Time">
            <input
              className={inputClass}
              type="datetime-local"
              value={starts}
              onChange={(e) => setStarts(e.target.value)}
            />
          </Field>
          <Field label="New End Time">
            <input
              className={inputClass}
              type="datetime-local"
              value={ends}
              onChange={(e) => setEnds(e.target.value)}
            />
          </Field>
          <div className="sm:col-span-2 flex justify-end">
            <ActionButton
              action="appointment"
              orderId={a.repair_order_id}
              data={{
                id: a.id,
                title: a.title,
                phone: a.phone,
                kind: a.kind,
                bayId: a.bay_id,
                startsAt: starts ? new Date(starts).toISOString() : null,
                endsAt: ends ? new Date(ends).toISOString() : null,
              }}
              disabled={!starts || !ends}
              onDone={() => setReschedule(false)}
            >
              Save Rescheduled Time
            </ActionButton>
          </div>
        </div>
      )}
    </article>
  );
}

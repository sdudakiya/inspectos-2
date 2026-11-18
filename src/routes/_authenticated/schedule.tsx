import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery, localInput, type Row } from "@/lib/operations";
import { boardQuery, baysQuery, customerLabel, type Bay } from "@/lib/shop-data";
import { ActionButton, Field, Panel, inputClass } from "@/components/operations/ActionForm";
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
  const list =
    appointments.data
      ?.filter((a) => localInput(new Date(a.starts_at)).slice(0, 10) === day)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at)) ?? [];
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-5">
      <div>
        <p className="label-caps text-primary">Plan the workshop</p>
        <h1 className="mt-1 text-3xl font-bold">Appointments & collection</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Times below use your device timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
          Overlapping bay bookings are refused; unassigned bookings default to four concurrent
          appointments.
        </p>
      </div>
      <Field label="Calendar date">
        <input
          className={`${inputClass} max-w-xs`}
          type="date"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </Field>
      {appointments.isError ? (
        <p role="alert">
          Appointments could not be loaded.{" "}
          <button onClick={() => void appointments.refetch()}>Retry</button>
        </p>
      ) : appointments.isPending ? (
        <p>Loading appointments…</p>
      ) : !list.length ? (
        <p className="rounded border border-dashed p-6 text-sm text-muted-foreground">
          No appointments on this date.
        </p>
      ) : (
        list.map((a) => (
          <Appointment
            key={a.id}
            appointment={a}
            editable={can("ro.create")}
            bays={bays.data ?? []}
          />
        ))
      )}
      {can("ro.create") && (
        <Panel title="Book an appointment">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Customer / appointment name">
              <input
                className={inputClass}
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="Contact phone with country code">
              <input
                className={inputClass}
                value={phone}
                maxLength={30}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Field label="Visit type">
              <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="service">Service visit</option>
                <option value="collection">Vehicle collection</option>
              </select>
            </Field>
            <Field label="Existing repair order (optional for service visits)">
              <select
                className={inputClass}
                value={orderId}
                onChange={(e) => setOrder(e.target.value)}
              >
                <option value="">New visit</option>
                {orders.data?.map((o) => (
                  <option key={o.id} value={o.id!}>
                    #{o.ro_number} · {customerLabel(o)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Start">
              <input
                className={inputClass}
                type="datetime-local"
                value={starts}
                onChange={(e) => setStarts(e.target.value)}
              />
            </Field>
            <Field label="End">
              <input
                className={inputClass}
                type="datetime-local"
                value={ends}
                onChange={(e) => setEnds(e.target.value)}
              />
            </Field>
            <Field label="Bay">
              <select className={inputClass} value={bayId} onChange={(e) => setBay(e.target.value)}>
                <option value="">Unassigned</option>
                {bays.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Visit note">
              <input
                className={inputClass}
                value={note}
                maxLength={1000}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </div>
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
              setDay(starts.slice(0, 10));
            }}
          >
            Book appointment
          </ActionButton>
        </Panel>
      )}
    </div>
  );
}
function Appointment({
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
  return (
    <Panel
      title={a.title}
      description={`${a.kind} · ${new Date(a.starts_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}–${new Date(a.ends_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${a.state} · ${bays.find((b) => b.id === a.bay_id)?.name ?? "Unassigned"}`}
    >
      <p className="text-sm">
        {a.phone}
        {a.note && ` · ${a.note}`}
      </p>
      {editable && ["booked", "arrived"].includes(a.state) && (
        <div className="flex flex-wrap gap-2">
          {(a.state === "booked"
            ? ["arrived", "no_show", "cancelled"]
            : ["completed", "cancelled"]
          ).map((state) => (
            <ActionButton key={state} action="appointment_state" data={{ id: a.id, state }}>
              {state.replace("_", " ")}
            </ActionButton>
          ))}
          {a.state === "booked" && (
            <button className="px-3 text-sm underline" onClick={() => setReschedule(!reschedule)}>
              Reschedule
            </button>
          )}
        </div>
      )}
      {reschedule && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="New start">
            <input
              className={inputClass}
              type="datetime-local"
              value={starts}
              onChange={(e) => setStarts(e.target.value)}
            />
          </Field>
          <Field label="New end">
            <input
              className={inputClass}
              type="datetime-local"
              value={ends}
              onChange={(e) => setEnds(e.target.value)}
            />
          </Field>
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
            Save new time
          </ActionButton>
        </div>
      )}
    </Panel>
  );
}

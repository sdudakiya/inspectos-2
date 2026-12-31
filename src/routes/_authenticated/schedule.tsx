import { privatePageHead } from "@/lib/page-head";
import { LoadingRows } from "@/components/ui/skeleton";
import { useRuntime } from "@/lib/admin";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery, localInput, type Row } from "@/lib/operations";
import { boardQuery, statusesQuery, baysQuery, customerLabel, type Bay } from "@/lib/shop-data";
import { ActionButton, Field, Panel, inputClass } from "@/components/operations/ActionForm";
import {
  AlertCircle,
  Calendar as CalendarIcon,
  Clock,
  Info,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { appointmentCheckIn } from "@/lib/checkin-validation";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  pendingInspections,
  queueInspection,
  syncInspections,
  type OfflineAppointmentArgs,
} from "@/lib/offline-inspections";

export const Route = createFileRoute("/_authenticated/schedule")({
  head: () =>
    privatePageHead(
      "Appointments — ClaritAuto",
      "See upcoming visits and manage workshop appointments.",
    ),
  component: Schedule,
});

/** Formats duration between two millisecond timestamps */
function formatDuration(ms: number): string | null {
  if (isNaN(ms) || ms <= 0) return null;
  const mins = Math.round(ms / (60 * 1000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min${m === 1 ? "" : "s"}`;
  if (m === 0) return `${h} hr${h === 1 ? "" : "s"}`;
  return `${h} hr${h === 1 ? "" : "s"} ${m} min${m === 1 ? "" : "s"}`;
}

/** Returns sensible default start and end times for a target date */
function getDefaultSlot(targetDayStr: string) {
  const now = new Date();
  const todayStr = localInput(now).slice(0, 10);
  let start: Date;

  if (targetDayStr === todayStr) {
    // Current day: round up to next 15-minute slot at least 15 min ahead
    start = new Date(now.getTime() + 15 * 60 * 1000);
    start.setMinutes(Math.ceil(start.getMinutes() / 15) * 15, 0, 0);
  } else {
    // Future/other day: default to 09:00 AM on that day
    start = new Date(`${targetDayStr}T09:00:00`);
    if (isNaN(start.getTime())) {
      start = new Date(now.getTime() + 15 * 60 * 1000);
    }
  }

  // Standard 1-hour slot
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return {
    starts: localInput(start),
    ends: localInput(end),
  };
}

const QUICK_PROMISED_PRESETS = [
  { label: "+2 Hours", ms: 2 * 60 * 60 * 1000 },
  { label: "+4 Hours", ms: 4 * 60 * 60 * 1000 },
  { label: "Today 5 PM", type: "today5pm" as const },
  { label: "Tomorrow 12 PM", type: "tomorrow12pm" as const },
  { label: "Tomorrow 5 PM", type: "tomorrow5pm" as const },
  { label: "In 2 Days", type: "in2days" as const },
  { label: "Next Week", type: "nextweek" as const },
];

function iso(ms: number) {
  return Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
}
function Schedule() {
  const [checkIn, setCheckIn] = useState<Row<"appointments"> | null>(null);
  const initialCheckIn = useMemo(() => (checkIn ? appointmentCheckIn(checkIn) : null), [checkIn]);
  const { me, can } = useAuth();
  const queryClient = useQueryClient();
  const scheduling = useRuntime().data?.features?.scheduling !== false;
  const canSchedule = can("ro.create") || can("ro.assign_bay");
  const [day, setDay] = useState(localInput(new Date()).slice(0, 10));
  const appointments = useQuery(
    operationsQuery("appointments", canSchedule ? me?.shop?.id : undefined, undefined, { day }),
  );
  const bays = useQuery(baysQuery);
  const statuses = useQuery(statusesQuery);
  const [title, setTitle] = useState("");
  const [phone, setPhone] = useState("");
  const [kind, setKind] = useState<"service" | "collection">("service");
  const [orderId, setOrder] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [bayId, setBay] = useState("");
  const [note, setNote] = useState("");
  const [showBooking, setShowBooking] = useState(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingRequestId, setBookingRequestId] = useState(() => crypto.randomUUID());
  const arrivedPickup = appointments.data?.some(
    (a) => a.kind === "collection" && a.state === "arrived",
  );
  const orders = useQuery({
    ...boardQuery,
    enabled: canSchedule && !!(showBooking || arrivedPickup),
    refetchInterval: arrivedPickup ? 30000 : false,
  });
  const readyForCollection = new Set(
    orders.data
      ?.filter(
        (o) =>
          !o.is_archived &&
          o.qc_status !== "failed" &&
          statuses.data?.some((s) => s.id === o.current_status_id && s.is_terminal),
      )
      .map((o) => o.id),
  );
  const [selectedCustomer, setSelectedCustomer] = useState<{
    id: string;
    name: string;
    vehicleId?: string;
  } | null>(null);

  function resetBooking() {
    setShowBooking(false);
    setTitle("");
    setPhone("");
    setSelectedCustomer(null);
    setOrder("");
    setNote("");
    setKind("service");
    setBay("");
    setStarts("");
    setEnds("");
    setBookingRequestId(crypto.randomUUID());
    setDebouncedSearch("");
  }
  const searchTerm =
    title.trim().length >= 2 ? title.trim() : phone.trim().length >= 3 ? phone.trim() : "";
  const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 250);
    return () => clearTimeout(t);
  }, [searchTerm]);

  const {
    data: customerSuggestions = [],
    isSuccess: searched,
    isError: searchFailed,
  } = useQuery({
    queryKey: ["schedule-customer-suggestions", me?.shop?.id, debouncedSearch],
    enabled: !!me?.shop?.id && showBooking && debouncedSearch.length >= 2 && !selectedCustomer,
    queryFn: async () => {
      const safe = debouncedSearch.replace(/[%,()]/g, "");
      const digits = safe.replace(/\D/g, "");

      type Suggestion = {
        customerId: string;
        vehicleId?: string;
        customerName: string;
        phone: string;
        vehicleText: string;
        label: string;
      };
      const list: Suggestion[] = [];
      const seen = new Set<string>();

      // 1. Search vehicles by plate
      const { data: vehData, error: vehicleError } = await supabase
        .from("vehicles")
        .select(
          "id, year, make, model, license_plate, customers!inner(id, first_name, last_name, phone_mobile)",
        )
        .eq("shop_id", me!.shop!.id)
        .ilike("license_plate", `%${safe}%`)
        .limit(4);
      if (vehicleError) throw vehicleError;

      if (vehData) {
        for (const item of vehData) {
          const c = item.customers as unknown as {
            id: string;
            first_name: string;
            last_name: string;
            phone_mobile: string;
          };
          if (c && !seen.has(c.id)) {
            seen.add(c.id);
            const vText = `${item.year} ${item.make} ${item.model}${item.license_plate ? ` (${item.license_plate})` : ""}`;
            list.push({
              customerId: c.id,
              customerName: `${c.first_name} ${c.last_name}`.trim(),
              phone: c.phone_mobile,
              vehicleText: vText,
              vehicleId: item.id,
              label: `${c.first_name} ${c.last_name} · ${vText}`,
            });
          }
        }
      }

      // 2. Search customers by name, phone, email
      const ors = [
        `first_name.ilike.%${safe}%`,
        `last_name.ilike.%${safe}%`,
        `email.ilike.%${safe}%`,
      ];
      if (digits.length >= 3) ors.push(`phone_mobile.ilike.%${digits}%`);
      const { data: custData, error: customerError } = await supabase
        .from("customers")
        .select(
          "id, first_name, last_name, phone_mobile, vehicles(id, year, make, model, license_plate)",
        )
        .eq("shop_id", me!.shop!.id)
        .or(ors.join(","))
        .limit(5);

      if (customerError) throw customerError;
      if (custData) {
        for (const c of custData) {
          if (!seen.has(c.id)) {
            seen.add(c.id);
            const v = c.vehicles?.[0];
            const vText = v
              ? `${v.year} ${v.make} ${v.model}${v.license_plate ? ` (${v.license_plate})` : ""}`
              : "";
            list.push({
              customerId: c.id,
              customerName: `${c.first_name} ${c.last_name}`.trim(),
              phone: c.phone_mobile,
              vehicleText: vText,
              label: `${c.first_name} ${c.last_name} · ${c.phone_mobile}`,
            });
          }
        }
      }
      return list;
    },
  });

  const list =
    appointments.data
      ?.filter((a) => localInput(new Date(a.starts_at)).slice(0, 10) === day)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at)) ?? [];

  const todayStr = localInput(new Date()).slice(0, 10);
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowStr = localInput(tomorrowDate).slice(0, 10);

  // Toggle booking and prefill slot if empty
  const toggleBooking = () => {
    if (!showBooking && (!starts || !ends)) {
      const slot = getDefaultSlot(day);
      setStarts(slot.starts);
      setEnds(slot.ends);
    }
    setShowBooking((v) => !v);
  };

  // When start time changes, auto-adjust end time if needed
  const handleStartChange = (val: string) => {
    setStarts(val);
    if (!val) return;
    const sTime = new Date(val).getTime();
    const eTime = ends ? new Date(ends).getTime() : NaN;
    if (isNaN(eTime) || eTime <= sTime) {
      setEnds(localInput(new Date(sTime + 2 * 60 * 60 * 1000)));
    }
  };

  // Quick promised time setter
  const promisedDate = (preset: (typeof QUICK_PROMISED_PRESETS)[number]) => {
    const sTime = starts ? new Date(starts).getTime() : new Date().getTime();
    if ("ms" in preset && preset.ms) {
      return new Date(sTime + preset.ms);
    }
    const d = new Date(sTime);
    if (preset.type === "today5pm") {
      d.setHours(17, 0, 0, 0);
      if (d.getTime() <= sTime) d.setDate(d.getDate() + 1);
    } else if (preset.type === "tomorrow12pm") {
      d.setDate(d.getDate() + 1);
      d.setHours(12, 0, 0, 0);
    } else if (preset.type === "tomorrow5pm") {
      d.setDate(d.getDate() + 1);
      d.setHours(17, 0, 0, 0);
    } else if (preset.type === "in2days") {
      d.setDate(d.getDate() + 2);
      d.setHours(17, 0, 0, 0);
    } else if (preset.type === "nextweek") {
      d.setDate(d.getDate() + 7);
    }
    return d;
  };

  // Validation calculations
  const sTime = starts ? new Date(starts).getTime() : NaN;
  const eTime = ends ? new Date(ends).getTime() : NaN;
  const durationMs = eTime - sTime;

  const isPast = !isNaN(sTime) && sTime <= Date.now();
  const isInvalidRange = !Number.isFinite(durationMs) || durationMs <= 0;

  const isBookingValid =
    Boolean(title.trim()) &&
    phone.trim().length >= 5 &&
    Boolean(starts) &&
    Boolean(ends) &&
    !isNaN(durationMs) &&
    durationMs >= (kind === "service" ? 30 * 60_000 : 1) &&
    durationMs <= (kind === "service" ? 90 * 24 : 12) * 3600 * 1000 &&
    !isPast &&
    (kind !== "collection" || Boolean(orderId));

  async function submitBooking() {
    if (!isBookingValid || !me?.userId || !me.shop?.id) return;
    const startsAt = iso(sTime);
    const endsAt = iso(kind === "service" ? sTime + 30 * 60_000 : eTime);
    if (!startsAt || !endsAt) return;
    const args: OfflineAppointmentArgs = {
      title: title.trim(),
      phone: phone.trim(),
      kind,
      startsAt,
      endsAt,
      promisedPickupAt: kind === "service" ? iso(eTime) : null,
      bayId: bayId || null,
      customerId: selectedCustomer?.id,
      vehicleId: selectedCustomer?.vehicleId,
      note,
    };
    const jobId = "appointment:" + bookingRequestId;
    setBookingBusy(true);
    let durability: "persistent" | "best-effort";
    try {
      durability = await queueInspection({
        id: jobId,
        kind: "appointment",
        requestId: bookingRequestId,
        orderId: orderId || undefined,
        shopId: me.shop.id,
        userId: me.userId,
        title: args.title,
        createdAt: new Date().toISOString(),
        args,
      });
    } catch {
      if (navigator.onLine) {
        try {
          const { error } = await supabase.rpc("book_appointment", {
            p_request_id: bookingRequestId,
            p_data: args,
            p_order: orderId || undefined,
          });
          if (error) throw error;
          toast.success("Appointment booked");
          void queryClient.invalidateQueries({ queryKey: ["operations", "appointments"] });
          resetBooking();
          setBookingBusy(false);
          return;
        } catch (error) {
          toast.error((error as Error).message);
          setBookingBusy(false);
          return;
        }
      }
      toast.error("Could not save this booking on the device. The appointment was not queued.");
      setBookingBusy(false);
      return;
    }
    const wasOnline = navigator.onLine;
    resetBooking();
    if (wasOnline) {
      try {
        await syncInspections(me.userId, me.shop.id, false);
      } catch {
        // The outbox retains the booking and shows the sync error.
      }
    }
    try {
      const remaining = await pendingInspections(me.userId, me.shop.id);
      const queued = remaining.find((job) => job.id === jobId);
      if (!queued) {
        toast.success("Appointment booked");
        void queryClient.invalidateQueries({ queryKey: ["operations", "appointments"] });
      } else {
        const reason = queued.error
          ? " " + queued.error
          : wasOnline
            ? " It remains queued for retry."
            : " It will be checked when the connection returns.";
        toast.message("Booking saved on this device; slot not confirmed", {
          description:
            durability === "persistent"
              ? "Persistent browser storage is enabled." + reason
              : "Browser storage is best effort." + reason,
        });
      }
    } catch {
      toast.error(
        "Booking was written to the outbox, but its status could not be read. Keep this page open and check the outbox.",
      );
    } finally {
      setBookingBusy(false);
    }
  }

  if (!canSchedule) {
    return (
      <div className="flex h-96 flex-col items-center justify-center p-6 text-center">
        <p className="text-xs text-muted-foreground">
          Scheduling is restricted to service advisors and shop managers.
        </p>
      </div>
    );
  }

  return (
    <div className="schedule-page page max-w-5xl space-y-6 animate-fade-in">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1>Schedule</h1>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Appointments use your device time zone (
            {Intl.DateTimeFormat().resolvedOptions().timeZone}).
            {me?.shop?.timezone &&
              me.shop.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone &&
              ` Customer pickup slots use the shop time zone (${me.shop.timezone}).`}
          </p>
        </div>

        {!scheduling && <p>Scheduling is disabled. You can finish or cancel existing bookings.</p>}
        {scheduling && can("ro.create") && (
          <Button
            onClick={toggleBooking}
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
            aria-label="Appointment date"
            value={day}
            onChange={(e) => {
              if (!e.target.value) return;
              setDay(e.target.value);
              if (showBooking) {
                const slot = getDefaultSlot(e.target.value);
                setStarts(slot.starts);
                setEnds(slot.ends);
              }
            }}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            aria-pressed={day === todayStr}
            onClick={() => {
              setDay(todayStr);
              if (showBooking) {
                const slot = getDefaultSlot(todayStr);
                setStarts(slot.starts);
                setEnds(slot.ends);
              }
            }}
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
            aria-pressed={day === tomorrowStr}
            onClick={() => {
              setDay(tomorrowStr);
              if (showBooking) {
                const slot = getDefaultSlot(tomorrowStr);
                setStarts(slot.starts);
                setEnds(slot.ends);
              }
            }}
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

        <span
          key={day}
          role="status"
          className="amount-change ml-auto text-xs font-mono text-muted-foreground"
        >
          {list.length} booked for{" "}
          {new Date(day + "T00:00:00").toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            weekday: "short",
          })}
        </span>
      </div>

      {/* ── New Appointment Form (Collapsible/Conditional) ── */}
      {scheduling && showBooking && can("ro.create") && (
        <Panel
          title="Book New Appointment"
          description="Create a confirmed drop-off slot or schedule a vehicle collection."
          className="border-primary/40 animate-slide-down"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {selectedCustomer && (
              <div className="sm:col-span-2 flex items-center justify-between rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2 text-xs text-primary font-medium animate-fade-in">
                <span>
                  ✓ Auto-linked to existing customer: <strong>{selectedCustomer.name}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCustomer(null)}
                  className="text-xs font-semibold underline hover:text-foreground"
                >
                  Clear / Pick different
                </button>
              </div>
            )}

            <Field label="Customer / Vehicle Name">
              <input
                className={inputClass}
                placeholder="e.g. Sameer S (2027 M&M M)"
                value={title}
                maxLength={200}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setSelectedCustomer(null);
                }}
              />
            </Field>

            <Field label="Contact Phone">
              <input
                className={inputClass}
                placeholder="+91 99999 99999"
                value={phone}
                maxLength={30}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setSelectedCustomer(null);
                }}
              />
            </Field>

            {!selectedCustomer &&
              searchTerm === debouncedSearch &&
              searchTerm.length >= 2 &&
              (searchFailed || (searched && !customerSuggestions.length)) && (
                <p role="status" className="sm:col-span-2 text-sm text-muted-foreground">
                  {searchFailed
                    ? "Customer search failed. Check the connection and try again."
                    : "No matching customer or vehicle. Try another phone number or continue with the details above."}
                </p>
              )}
            {searchTerm === debouncedSearch &&
              customerSuggestions.length > 0 &&
              !selectedCustomer && (
                <div className="sm:col-span-2 rounded-xl border border-primary/30 bg-card p-2.5 shadow-lg space-y-1.5 animate-slide-down">
                  <p className="text-[11px] font-semibold text-muted-foreground px-1">
                    Matching existing customer & vehicle in workshop:
                  </p>
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {customerSuggestions.map((s) => (
                      <button
                        key={s.customerId}
                        type="button"
                        onClick={() => {
                          setTitle(s.customerName);
                          setPhone(s.phone);
                          setSelectedCustomer({
                            id: s.customerId,
                            name: s.customerName,
                            vehicleId: s.vehicleId,
                          });
                        }}
                        className="w-full text-left rounded-lg p-2 text-xs hover:bg-primary/10 hover:text-primary transition-colors flex items-center justify-between gap-2 border border-border/30 bg-surface/50"
                      >
                        <div>
                          <span className="font-semibold text-foreground">{s.customerName}</span>
                          <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                            {s.phone}
                          </span>
                        </div>
                        {s.vehicleText && (
                          <span className="text-primary text-[11px] font-semibold bg-primary/10 px-2 py-0.5 rounded-md">
                            {s.vehicleText}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            <Field label="Visit Type">
              <select
                className={inputClass}
                value={kind}
                onChange={(e) =>
                  setKind(e.target.value === "collection" ? "collection" : "service")
                }
              >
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

            {/* Start Time Field */}
            <div className="space-y-1.5">
              <Field label={kind === "service" ? "Arrival time" : "Pickup slot starts"}>
                <input
                  className={cn(inputClass, isPast && "border-warning/60 focus:ring-warning")}
                  type="datetime-local"
                  value={starts}
                  onChange={(e) => handleStartChange(e.target.value)}
                />
              </Field>
              {isPast && (
                <p className="text-[11px] text-warning flex items-center gap-1">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  Start time must be in the future.
                </p>
              )}
            </div>

            {/* End Time Field & Quick Duration */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-foreground/90">
                  {kind === "service" ? "Promised pickup" : "Pickup slot ends"}
                </span>
                {!isNaN(durationMs) && durationMs > 0 && (
                  <span className="text-[11px] font-mono text-primary flex items-center gap-1 font-semibold">
                    <Clock className="h-3 w-3" />
                    {formatDuration(durationMs)} stay
                  </span>
                )}
              </div>
              <input
                className={cn(
                  inputClass,
                  isInvalidRange && "border-destructive/60 focus:ring-destructive",
                )}
                type="datetime-local"
                aria-label={kind === "service" ? "Promised pickup" : "Pickup slot ends"}
                value={ends}
                onChange={(e) => setEnds(e.target.value)}
              />

              {/* Quick Promised Pick-up Presets */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-muted-foreground mr-1 flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-primary" /> Presets:
                </span>
                {QUICK_PROMISED_PRESETS.filter((preset, index, all) => {
                  const time = promisedDate(preset).getTime();
                  const delta = time - sTime;
                  return (
                    delta >= (kind === "service" ? 1800000 : 1) &&
                    delta <= (kind === "service" ? 90 * 24 : 12) * 3600000 &&
                    all.findIndex((p) => promisedDate(p).getTime() === time) === index
                  );
                }).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setEnds(localInput(promisedDate(preset)))}
                    className="min-h-11 rounded-md border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                  >
                    {"ms" in preset
                      ? preset.label
                      : promisedDate(preset).toLocaleString([], {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                  </button>
                ))}
              </div>
            </div>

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

            {/* Duration / Stay summary */}
            {durationMs > 0 && (
              <div className="sm:col-span-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-foreground flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium">
                  <Clock className="h-4 w-4 text-primary shrink-0" />
                  Vehicle stay duration: <strong>{formatDuration(durationMs)}</strong>
                </span>
                <span className="text-muted-foreground text-[11px]">
                  Drop-off arrival to promised pickup
                </span>
              </div>
            )}

            {/* Invalid Range Error */}
            {isInvalidRange && (
              <div className="sm:col-span-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>Promised pick-up date must be after the drop-off arrival time.</span>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border/30">
            <Button
              variant="secondary"
              size="sm"
              onClick={resetBooking}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button disabled={!isBookingValid || bookingBusy} onClick={() => void submitBooking()}>
              {bookingBusy ? "Saving booking…" : "Confirm Booking"}
            </Button>
          </div>
        </Panel>
      )}

      {/* ── Appointment List ── */}
      {appointments.isError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive"
        >
          <span>Appointments could not be refreshed.</span>
          <Button size="sm" variant="secondary" onClick={() => void appointments.refetch()}>
            <RefreshCw className="mr-1.5 h-3 w-3" /> Retry
          </Button>
        </div>
      ) : appointments.isPending ? (
        <LoadingRows label="Loading appointments" count={3} variant="appointment" />
      ) : !list.length ? (
        <div className="rounded-2xl border border-dashed border-border/60 glass p-12 text-center text-xs text-muted-foreground">
          No appointments scheduled for this date. Choose another day or ask your advisor to book a
          visit.
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((a) => (
            <AppointmentCard
              key={a.id}
              appointment={a}
              ready={readyForCollection.has(a.repair_order_id)}
              editable={can("ro.create")}
              bays={bays.data ?? []}
              onCheckIn={() => setCheckIn(a)}
            />
          ))}
        </div>
      )}
      {checkIn && (
        <QuickAddDialog open initialData={initialCheckIn} onClose={() => setCheckIn(null)} />
      )}
    </div>
  );
}

function AppointmentCard({
  appointment: a,
  ready,
  editable,
  bays,
  onCheckIn,
}: {
  appointment: Row<"appointments">;
  ready: boolean;
  editable: boolean;
  bays: Bay[];
  onCheckIn: () => void;
}) {
  const scheduling = useRuntime().data?.features?.scheduling !== false;
  const [reschedule, setReschedule] = useState(false);
  const [closeReason, setCloseReason] = useState<string | null>(null);
  const arrivedForService = a.kind === "service" && a.state === "arrived" && !a.repair_order_id;
  const [starts, setStarts] = useState(localInput(new Date(a.starts_at)));
  const [ends, setEnds] = useState(localInput(new Date(a.promised_pickup_at ?? a.ends_at)));

  const bayName = bays.find((b) => b.id === a.bay_id)?.name;
  const slotStart = new Date(a.starts_at);
  const slotEnd = new Date(a.ends_at);
  const startTime = slotStart.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const endTime = slotEnd.toLocaleString([], {
    month: slotStart.toDateString() === slotEnd.toDateString() ? undefined : "short",
    day: slotStart.toDateString() === slotEnd.toDateString() ? undefined : "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const stateColors: Record<string, string> = {
    booked: "bg-secondary/15 text-foreground border-secondary/30",
    arrived: "bg-primary/15 text-primary border-primary/30",
    completed: "bg-success/15 text-success border-success/30",
    no_show: "bg-destructive/15 text-destructive border-destructive/30",
    cancelled: "bg-muted text-muted-foreground border-border/40",
  };

  // Reschedule validation & auto-adjust
  const handleRescheduleStart = (val: string) => {
    setStarts(val);
    if (!val) return;
    const sTime = new Date(val).getTime();
    const eTime = ends ? new Date(ends).getTime() : NaN;
    if (isNaN(eTime) || eTime <= sTime) {
      setEnds(localInput(new Date(sTime + 2 * 60 * 60 * 1000)));
    }
  };

  const sTime = starts ? new Date(starts).getTime() : NaN;
  const eTime = ends ? new Date(ends).getTime() : NaN;
  const durationMs = eTime - sTime;

  const isInvalidRange = !Number.isFinite(durationMs) || durationMs <= 0;
  const isPast = !isNaN(sTime) && sTime <= Date.now();

  const isRescheduleValid =
    Boolean(starts) &&
    Boolean(ends) &&
    !isNaN(durationMs) &&
    durationMs >= (a.kind === "service" ? 30 * 60_000 : 1) &&
    durationMs <= (a.kind === "service" ? 90 * 24 : 12) * 3600 * 1000 &&
    !isPast;

  return (
    <article className="ticket transition-all hover:border-primary/40 space-y-3">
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
              {a.kind === "collection" && a.state === "completed"
                ? "Vehicle collected"
                : a.state.replace("_", " ")}
            </span>
            <span className="rounded-md bg-accent/60 px-2 py-0.5 text-xs font-medium text-foreground capitalize">
              {a.kind}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1 font-mono">
              <Clock className="h-3.5 w-3.5 text-primary" />
              {a.kind === "service" ? "Arrival slot" : "Pickup slot"} · {startTime} – {endTime}
            </span>

            {a.promised_pickup_at && (
              <span>
                Promised pickup ·{" "}
                {new Date(a.promised_pickup_at).toLocaleString([], {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </span>
            )}
            {bayName && (
              <span className="flex items-center gap-1 font-medium">
                <MapPin className="h-3.5 w-3.5 text-foreground" />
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
            {a.kind === "collection" && a.state === "arrived" && !ready && (
              <p className="text-xs text-muted-foreground">
                Handover requires a completed repair order and cleared QC.
              </p>
            )}
            {arrivedForService && (
              <>
                <Button size="sm" onClick={onCheckIn}>
                  Check in
                </Button>
                <Button size="sm" variant="outline" onClick={() => setCloseReason("")}>
                  Close without service
                </Button>
              </>
            )}
            {(a.state === "booked"
              ? ["arrived", "no_show", "cancelled"]
              : arrivedForService
                ? []
                : ["completed", "cancelled"]
            ).map((state) => (
              <ActionButton
                key={state}
                action="appointment_state"
                disabled={a.kind === "collection" && state === "completed" && !ready}
                data={{ id: a.id, state }}
                className="capitalize text-xs h-7 px-2.5"
              >
                {state === "completed" && a.kind === "collection"
                  ? "Confirm key handover"
                  : state.replace("_", " ")}
              </ActionButton>
            ))}
            {scheduling && a.state === "booked" && (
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

      {editable && arrivedForService && closeReason !== null && (
        <div className="space-y-2">
          <Field label="Reason for closing without service">
            <input
              className={inputClass}
              value={closeReason}
              maxLength={1000}
              onChange={(e) => setCloseReason(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setCloseReason(null)}>
              Keep arrival open
            </Button>
            <ActionButton
              action="appointment_state"
              data={{ id: a.id, state: "cancelled", reason: closeReason }}
              disabled={closeReason.trim().length < 3}
              onDone={() => setCloseReason(null)}
            >
              Confirm close without service
            </ActionButton>
          </div>
        </div>
      )}

      {/* Reschedule Inline Form */}
      {reschedule && (
        <div className="grid gap-3 sm:grid-cols-2 rounded-xl border border-primary/30 bg-card/60 p-3.5 animate-slide-down">
          <div className="space-y-1">
            <Field label={a.kind === "service" ? "Arrival time" : "Pickup slot starts"}>
              <input
                className={inputClass}
                type="datetime-local"
                value={starts}
                onChange={(e) => handleRescheduleStart(e.target.value)}
              />
            </Field>
            {isPast && (
              <p className="text-[11px] text-warning flex items-center gap-1">
                <AlertCircle className="h-3 w-3 shrink-0" />
                Start time must be in the future.
              </p>
            )}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground/90">
                {a.kind === "service" ? "Promised pickup" : "Pickup slot ends"}
              </span>
              {!isNaN(durationMs) && durationMs > 0 && (
                <span className="text-[11px] font-mono text-primary flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {formatDuration(durationMs)}
                </span>
              )}
            </div>
            <input
              className={inputClass}
              type="datetime-local"
              aria-label={a.kind === "service" ? "Promised pickup" : "Pickup slot ends"}
              value={ends}
              onChange={(e) => setEnds(e.target.value)}
            />
          </div>

          {isInvalidRange && (
            <div className="sm:col-span-2 rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Promised pick-up date must be after the drop-off time.</span>
            </div>
          )}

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
                startsAt: iso(sTime),
                endsAt: iso(a.kind === "service" ? sTime + 30 * 60_000 : eTime),
                promisedPickupAt: a.kind === "service" ? iso(eTime) : null,
              }}
              disabled={!isRescheduleValid}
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

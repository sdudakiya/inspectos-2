import { useDebounced } from "@/hooks/use-debounced";
import { activeVehicleOrderQuery } from "@/lib/shop-data";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Car, Search, UserRound, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import type { CountryCode } from "libphonenumber-js";
import { toE164 } from "@/lib/phone";
import { parseAppError } from "@/lib/errors";
import {
  validateCheckin,
  type CheckinFields,
  type QuickAddInitialData,
} from "@/lib/checkin-validation";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import {
  pendingInspections,
  queueInspection,
  syncInspections,
  type OfflineCheckinArgs,
} from "@/lib/offline-inspections";

const empty = {
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  optIn: false,
  year: "",
  make: "",
  model: "",
  vin: "",
  plate: "",
  odometer: "",
  concern: "",
  keytag: "",
  waitType: "dropoff",
  eta: "",
};
type Form = typeof empty;
type Customer = {
  id: string;
  first_name: string;
  last_name: string;
  phone_mobile: string;
  email: string | null;
  whatsapp_opt_in: boolean;
};
type Vehicle = {
  id: string;
  year: number;
  make: string;
  model: string;
  license_plate: string | null;
  vin: string | null;
};

function toLocalDatetimeInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function getPresetDatetime(
  type: "2h" | "4h" | "today5pm" | "tomorrow12pm" | "tomorrow5pm" | "in2days",
) {
  const now = new Date();
  if (type === "2h") return toLocalDatetimeInput(new Date(now.getTime() + 2 * 3600 * 1000));
  if (type === "4h") return toLocalDatetimeInput(new Date(now.getTime() + 4 * 3600 * 1000));
  if (type === "today5pm") {
    const d = new Date(now);
    d.setHours(17, 0, 0, 0);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return toLocalDatetimeInput(d);
  }
  if (type === "tomorrow12pm") {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(12, 0, 0, 0);
    return toLocalDatetimeInput(d);
  }
  if (type === "tomorrow5pm") {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(17, 0, 0, 0);
    return toLocalDatetimeInput(d);
  }
  if (type === "in2days") {
    const d = new Date(now);
    d.setDate(d.getDate() + 2);
    d.setHours(17, 0, 0, 0);
    return toLocalDatetimeInput(d);
  }
  return "";
}

function Field({
  id,
  label,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && (
        <p id={`${id}-err`} className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function QuickAddDialog({
  open,
  onClose,
  initialData,
}: {
  open: boolean;
  onClose: () => void;
  initialData?: QuickAddInitialData | null;
}) {
  const { me } = useAuth();
  const shopId = me?.shop?.id;
  const [f, setF] = useState<Form>(empty);
  const [touched, setTouched] = useState<Partial<Record<keyof Form, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkinRequestId, setCheckinRequestId] = useState(() => crypto.randomUUID());
  const [search, setSearch] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [vehicleId, setVehicleId] = useState<string | "new">("new");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const term = useDebounced(search.trim());

  // Auto-search strings for proactive match
  const lookupPhone = useDebounced(f.phone.trim(), 250);
  const lookupPlate = useDebounced(f.plate.trim(), 250);
  const lookupEmail = useDebounced(f.email.trim(), 250);
  const lookupFirst = useDebounced(f.firstName.trim(), 250);

  useEffect(() => {
    if (open) {
      setCustomer(
        initialData?.customerId
          ? {
              id: initialData.customerId,
              first_name: initialData.firstName ?? "",
              last_name: initialData.lastName ?? "",
              phone_mobile: initialData.phone ?? "",
              email: null,
              whatsapp_opt_in: false,
            }
          : null,
      );
      setVehicleId(initialData?.vehicleId ?? "new");
      setTouched({});
      setSubmitted(false);
      setSearch("");
      setF({
        ...empty,
        firstName: initialData?.firstName ?? "",
        lastName: initialData?.lastName ?? "",
        phone: initialData?.phone ?? "",
        concern: initialData?.concern ?? "",
        eta: initialData?.promisedDate
          ? toLocalDatetimeInput(new Date(initialData.promisedDate))
          : getPresetDatetime("today5pm"),
      });
    }
  }, [open, initialData]);

  // Proactive search across customers and vehicles by plate, phone, email, or name
  const { data: autoMatch } = useQuery({
    queryKey: [
      "customer-auto-match",
      shopId,
      lookupPhone,
      lookupPlate,
      lookupEmail,
      lookupFirst,
      f.lastName,
    ],
    enabled:
      !!shopId &&
      !customer &&
      open &&
      (lookupPhone.replace(/\D/g, "").length >= 7 ||
        lookupPlate.length >= 2 ||
        (lookupEmail.includes("@") && lookupEmail.length >= 5) ||
        lookupFirst.length >= 2),
    queryFn: async () => {
      // 1. License plate match
      if (lookupPlate && lookupPlate.length >= 2) {
        const cleanPlate = lookupPlate.toUpperCase().replace(/\s+/g, "");
        const { data: vehMatch } = await supabase
          .from("vehicles")
          .select("id, license_plate, customer_id, customers!inner(*)")
          .eq("shop_id", shopId!)
          .ilike("license_plate", cleanPlate.replace(/[%_\\]/g, ""))
          .limit(2);
        if (vehMatch?.length === 1 && vehMatch[0]?.customers) {
          return {
            customer: vehMatch[0].customers as unknown as Customer,
            vehicleId: vehMatch[0].id,
            plate: vehMatch[0].license_plate,
            matchedBy: `License plate ${lookupPlate}`,
          };
        }
      }

      // 2. Phone match (exact or last 10 digits)
      const digits = lookupPhone.replace(/\D/g, "");
      if (digits.length >= 7) {
        const searchSuffix = digits.slice(-10);
        const { data: custMatch } = await supabase
          .from("customers")
          .select("id, first_name, last_name, phone_mobile, email, whatsapp_opt_in")
          .eq("shop_id", shopId!)
          .ilike("phone_mobile", `%${searchSuffix}%`)
          .limit(1);
        if (custMatch && custMatch[0]) {
          return {
            customer: custMatch[0] as Customer,
            vehicleId: null,
            matchedBy: `Phone (${custMatch[0].phone_mobile})`,
          };
        }
      }

      // 3. Email match
      if (lookupEmail && lookupEmail.includes("@") && lookupEmail.length >= 5) {
        const { data: custMatch } = await supabase
          .from("customers")
          .select("id, first_name, last_name, phone_mobile, email, whatsapp_opt_in")
          .eq("shop_id", shopId!)
          .ilike("email", lookupEmail.toLowerCase().trim())
          .limit(1);
        if (custMatch && custMatch[0]) {
          return {
            customer: custMatch[0] as Customer,
            vehicleId: null,
            matchedBy: `Email (${custMatch[0].email})`,
          };
        }
      }

      // 4. Name match
      if (lookupFirst && lookupFirst.length >= 2) {
        let query = supabase
          .from("customers")
          .select("id, first_name, last_name, phone_mobile, email, whatsapp_opt_in")
          .eq("shop_id", shopId!)
          .ilike("first_name", lookupFirst);
        if (f.lastName.trim()) {
          query = query.ilike("last_name", f.lastName.trim());
        }
        const { data: custMatch } = await query.limit(1);
        if (custMatch && custMatch[0]) {
          return {
            customer: custMatch[0] as Customer,
            vehicleId: null,
            matchedBy: `Name (${custMatch[0].first_name} ${custMatch[0].last_name})`,
          };
        }
      }

      return null;
    },
  });

  const {
    data: matches = [],
    isSuccess: searched,
    isError: searchFailed,
  } = useQuery({
    queryKey: ["customer-search", shopId, term],
    enabled: !!shopId && term.length >= 2 && !customer,
    queryFn: async () => {
      const safe = term.replace(/[%,()]/g, "");
      const digits = safe.replace(/\D/g, "");

      const custMap = new Map<string, Customer>();

      // Search vehicles by plate
      const { data: vehData, error: vehicleError } = await supabase
        .from("vehicles")
        .select("id, license_plate, customers!inner(*)")
        .eq("shop_id", shopId!)
        .ilike("license_plate", `%${safe}%`)
        .limit(4);
      if (vehicleError) throw vehicleError;
      if (vehData) {
        for (const item of vehData) {
          if (item.customers) {
            const c = item.customers as unknown as Customer;
            custMap.set(c.id, c);
          }
        }
      }

      // Search customers by name, email, phone
      const ors = [
        `first_name.ilike.%${safe}%`,
        `last_name.ilike.%${safe}%`,
        `email.ilike.%${safe}%`,
      ];
      if (digits.length >= 3) ors.push(`phone_mobile.ilike.%${digits}%`);
      const { data, error } = await supabase
        .from("customers")
        .select("id, first_name, last_name, phone_mobile, email, whatsapp_opt_in")
        .eq("shop_id", shopId!)
        .or(ors.join(","))
        .limit(6);
      if (error) throw error;
      if (data) {
        for (const c of data as Customer[]) {
          custMap.set(c.id, c);
        }
      }
      return Array.from(custMap.values());
    },
  });

  const garageQuery = useQuery({
    queryKey: ["customer-vehicles", shopId, customer?.id],
    enabled: !!shopId && !!customer,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vehicles")
        .select("id, year, make, model, license_plate, vin")
        .eq("shop_id", shopId!)
        .eq("customer_id", customer!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Vehicle[];
    },
  });

  const garage = garageQuery.data ?? [];
  const missingVehicle = vehicleId !== "new" && !garage.some((v) => v.id === vehicleId);
  const { data: activeRo } = useQuery(
    activeVehicleOrderQuery(open ? shopId : undefined, vehicleId === "new" ? undefined : vehicleId),
  );
  const blockedByActive = !!activeRo && vehicleId !== "new";

  const errors = useMemo(
    () =>
      validateCheckin(f as unknown as CheckinFields, {
        country: me?.shop?.country_code as CountryCode | undefined,
        existingCustomer: !!customer,
        existingVehicle: vehicleId !== "new",
      }),
    [f, customer, vehicleId, me?.shop?.country_code],
  );

  const etaSummary = useMemo(() => {
    if (!f.eta) return null;
    const t = new Date(f.eta).getTime();
    if (isNaN(t)) return null;
    const diffHours = (t - Date.now()) / (3600 * 1000);
    if (diffHours <= 0) return "Promised date is in the past";
    if (diffHours < 24) return `Target: in ~${Math.round(diffHours * 10) / 10} hrs`;
    const days = Math.round((diffHours / 24) * 10) / 10;
    return `Target: in ~${days} days (${new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })})`;
  }, [f.eta]);
  const show = (k: keyof Form) =>
    submitted || touched[k] ? (errors as Record<string, string | undefined>)[k] : undefined;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });
  const inp = (k: keyof Form) => ({
    id: `qa-${k}`,
    value: f[k] as string,
    onChange: set(k),
    onBlur: () => setTouched((t) => ({ ...t, [k]: true })),
    "aria-invalid": !!show(k),
    "aria-describedby": show(k) ? `qa-${k}-err` : undefined,
    className: cn(show(k) && "border-destructive focus-visible:ring-destructive"),
  });

  function reset() {
    setF(empty);
    setTouched({});
    setSubmitted(false);
    setSearch("");
    setCheckinRequestId(crypto.randomUUID());
    setCustomer(null);
    setVehicleId("new");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setSubmitted(true);
    if (Object.keys(errors).length || blockedByActive || missingVehicle) return;
    setBusy(true);
    const jobId = "checkin:" + checkinRequestId;
    const data: OfflineCheckinArgs = {
      customer: customer
        ? { id: customer.id }
        : {
            firstName: f.firstName.trim(),
            lastName: f.lastName.trim(),
            phoneMobile: toE164(f.phone, me?.shop?.country_code as CountryCode)!,
            email: f.email.trim(),
            whatsappOptIn: f.optIn,
          },
      vehicle:
        vehicleId !== "new"
          ? { id: vehicleId, odometerIn: f.odometer ? Number(f.odometer) : undefined }
          : {
              year: Number(f.year),
              make: f.make.trim(),
              model: f.model.trim(),
              vin: f.vin.trim() || undefined,
              licensePlate: f.plate.trim() || undefined,
              odometerIn: f.odometer ? Number(f.odometer) : undefined,
            },
      concern: f.concern.trim() || undefined,
      keytag: f.keytag.trim() || undefined,
      waitType: f.waitType as OfflineCheckinArgs["waitType"],
      etaMinutes:
        f.eta && !isNaN(new Date(f.eta).getTime()) && new Date(f.eta).getTime() > Date.now()
          ? Math.max(1, Math.round((new Date(f.eta).getTime() - Date.now()) / (60 * 1000)))
          : f.eta && !isNaN(Number(f.eta)) && Number(f.eta) > 0
            ? Number(f.eta)
            : undefined,
      etaDueAt:
        f.eta && !isNaN(new Date(f.eta).getTime()) ? new Date(f.eta).toISOString() : undefined,
      appointmentId: initialData?.appointmentId,
    };
    try {
      if (!shopId || !me?.userId) throw new Error("Sign in to save this check-in.");
      const durability = await queueInspection({
        id: jobId,
        kind: "checkin",
        requestId: checkinRequestId,
        shopId,
        userId: me.userId,
        title:
          `${data.customer.firstName ?? customer?.first_name ?? "Customer"} · ${data.vehicle.make ?? "Vehicle"} ${data.vehicle.model ?? ""}`.trim(),
        createdAt: new Date().toISOString(),
        args: data,
      });
      const wasOnline = navigator.onLine;
      let orderId: string | undefined;
      if (wasOnline) {
        await syncInspections(me.userId, shopId, false, (job, savedOrderId) => {
          if (job.id === jobId) orderId = savedOrderId;
        });
      }
      const remaining = await pendingInspections(me.userId, shopId);
      const queued = remaining.find((job) => job.id === jobId);
      if (!queued && orderId) {
        if (initialData?.appointmentId)
          void qc.invalidateQueries({ queryKey: ["operations", "appointments"] });
        toast.success("Vehicle checked in", {
          description: "Open the order’s Messages tab to share a WhatsApp check-in update.",
        });
        void qc.invalidateQueries({ queryKey: ["board"] });
        reset();
        onClose();
        navigate({ to: "/ro/$orderId", params: { orderId } });
      } else if (queued) {
        const reason = queued.error
          ? " " + queued.error
          : " It will sync when the connection returns.";
        toast.message("Check-in saved on this device; repair order not confirmed", {
          description:
            (durability === "persistent"
              ? "Persistent browser storage is enabled."
              : "Browser storage is best effort.") + reason,
        });
        reset();
        onClose();
      } else {
        toast.error(
          "Check-in is saved but its status could not be confirmed. Keep this page open and check the offline work outbox.",
        );
      }
    } catch (error) {
      if (navigator.onLine) {
        try {
          const { data: orderId, error: rpcError } = await supabase.rpc(
            "checkin_order_idempotent",
            {
              p_request_id: checkinRequestId,
              p_data: data,
            },
          );
          if (rpcError) throw rpcError;
          if (!orderId) throw new Error("The server did not return a repair order ID.");
          if (initialData?.appointmentId)
            void qc.invalidateQueries({ queryKey: ["operations", "appointments"] });
          toast.success("Vehicle checked in", {
            description: "Open the order’s Messages tab to share a WhatsApp check-in update.",
          });
          void qc.invalidateQueries({ queryKey: ["board"] });
          reset();
          onClose();
          navigate({ to: "/ro/$orderId", params: { orderId } });
          return;
        } catch (directError) {
          toast.error(parseAppError(directError).message);
          return;
        }
      }
      toast.error(parseAppError(error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && !o && onClose()}>
      <DialogContent className="checkin-sheet max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Check in a vehicle</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-5">
          <fieldset disabled={busy} className="space-y-3 border-b pb-5">
            <legend className="mb-3 text-base font-bold text-primary">Customer</legend>
            {customer ? (
              <div className="flex items-center gap-3 rounded-md border border-primary/40 bg-primary/5 px-3 py-2">
                <UserRound className="h-4 w-4 text-primary" />
                <div className="flex-1">
                  <div className="font-medium">
                    {customer.first_name} {customer.last_name}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {customer.phone_mobile}
                    {customer.email ? ` · ${customer.email}` : ""}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setCustomer(null);
                    setVehicleId("new");
                  }}
                >
                  <X className="mr-1 h-3.5 w-3.5" /> Change
                </Button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-4 h-4 w-4 text-muted-foreground" />
                  <Input
                    aria-label="Find returning customer"
                    placeholder="Returning customer? Search name or phone"
                    className="pl-8"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {term === search.trim() &&
                    term.length >= 2 &&
                    (searchFailed || (searched && !matches.length)) && (
                      <p role="status" className="mt-2 text-sm text-muted-foreground">
                        {searchFailed
                          ? "Customer search failed. Check your connection and retry."
                          : "No customers match. Try another name or enter a new customer below."}
                      </p>
                    )}
                  {term === search.trim() && term.length >= 2 && matches.length > 0 && (
                    <div
                      role="listbox"
                      className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border bg-popover shadow-raised"
                    >
                      {matches.map((c) => (
                        <button
                          type="button"
                          role="option"
                          aria-selected={false}
                          key={c.id}
                          onClick={() => {
                            setVehicleId("new");
                            setCustomer(c);
                            setSearch("");
                          }}
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-accent"
                        >
                          <span className="font-medium">
                            {c.first_name} {c.last_name}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {c.phone_mobile}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {autoMatch &&
                  lookupPhone === f.phone.trim() &&
                  lookupPlate === f.plate.trim() &&
                  lookupEmail === f.email.trim() &&
                  lookupFirst === f.firstName.trim() && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setCustomer(autoMatch.customer);
                        setVehicleId(autoMatch.vehicleId ?? "new");
                        setSearch("");
                      }}
                    >
                      Use existing customer: {autoMatch.customer.first_name}{" "}
                      {autoMatch.customer.last_name}
                      {" · "}•••• {autoMatch.customer.phone_mobile.slice(-4)}
                      {"plate" in autoMatch && autoMatch.plate ? ` · ${autoMatch.plate}` : ""}
                    </Button>
                  )}
                <div className="grid grid-cols-2 gap-3">
                  <Field id="qa-firstName" label="First name" error={show("firstName")}>
                    <Input {...inp("firstName")} />
                  </Field>
                  <Field id="qa-lastName" label="Last name" error={show("lastName")}>
                    <Input {...inp("lastName")} />
                  </Field>
                  <Field id="qa-phone" label="Mobile phone" error={show("phone")}>
                    <Input {...inp("phone")} inputMode="tel" autoComplete="tel" />
                  </Field>
                  <Field id="qa-email" label="Email (optional)" error={show("email")}>
                    <Input {...inp("email")} type="email" />
                  </Field>
                  <label className="col-span-2 flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={f.optIn}
                      onCheckedChange={(v) => setF({ ...f, optIn: v === true })}
                    />
                    Customer agreed to receive WhatsApp updates
                  </label>
                </div>
              </>
            )}
          </fieldset>

          <fieldset disabled={busy} className="space-y-3 border-b pb-5">
            <legend className="mb-3 text-base font-bold text-primary">Vehicle</legend>
            {customer && garageQuery.isError ? (
              <p role="alert">
                Could not load vehicles.{" "}
                <button type="button" onClick={() => void garageQuery.refetch()}>
                  Retry
                </button>
              </p>
            ) : missingVehicle && !garageQuery.isPending ? (
              <p role="alert">
                Vehicle unavailable.{" "}
                <button type="button" onClick={() => setVehicleId("new")}>
                  Change vehicle
                </button>
              </p>
            ) : null}
            {customer && garageQuery.isSuccess && !missingVehicle && !garage.length && (
              <p className="text-sm text-muted-foreground">
                No saved vehicles. Enter the vehicle details below.
              </p>
            )}
            {customer && garage.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2">
                {garage.map((v) => (
                  <button
                    type="button"
                    key={v.id}
                    aria-pressed={vehicleId === v.id}
                    onClick={() => setVehicleId(v.id)}
                    className={cn(
                      "flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm",
                      vehicleId === v.id ? "border-primary bg-primary/10" : "hover:bg-accent",
                    )}
                  >
                    <Car className="h-4 w-4 text-muted-foreground" />
                    <span className="flex-1">
                      {v.year} {v.make} {v.model}
                    </span>
                    {v.license_plate && (
                      <span className="font-mono text-xs text-muted-foreground">
                        {v.license_plate}
                      </span>
                    )}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={vehicleId === "new"}
                  onClick={() => setVehicleId("new")}
                  className={cn(
                    "rounded-md border border-dashed px-3 py-2 text-left text-sm",
                    vehicleId === "new" ? "border-primary bg-primary/10" : "hover:bg-accent",
                  )}
                >
                  + Add another vehicle
                </button>
              </div>
            )}
            {activeRo && vehicleId !== "new" && (
              <div
                role="alert"
                className="space-y-2 rounded-md border border-primary/50 bg-primary/10 p-3 text-sm"
              >
                <p className="font-medium">
                  This vehicle already has an open repair order: RO #{activeRo.roNumber} (
                  {activeRo.status}).
                </p>
                <p className="text-muted-foreground">
                  Add new work to that order instead of opening a second one.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      reset();
                      onClose();
                      navigate({ to: "/ro/$orderId", params: { orderId: activeRo.id } });
                    }}
                  >
                    Open RO #{activeRo.roNumber}
                  </Button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {vehicleId === "new" && (
                <>
                  <Field id="qa-year" label="Year" error={show("year")}>
                    <Input {...inp("year")} inputMode="numeric" maxLength={4} />
                  </Field>
                  <Field id="qa-make" label="Make" error={show("make")}>
                    <Input {...inp("make")} />
                  </Field>
                  <Field id="qa-model" label="Model" error={show("model")}>
                    <Input {...inp("model")} />
                  </Field>
                  <Field id="qa-plate" label="Plate" error={show("plate")}>
                    <Input {...inp("plate")} />
                  </Field>
                  <Field id="qa-vin" label="VIN" error={show("vin")}>
                    <Input
                      {...inp("vin")}
                      maxLength={17}
                      className={cn("uppercase", show("vin") && "border-destructive")}
                    />
                  </Field>
                </>
              )}
              <Field
                id="qa-odometer"
                label={`Odometer (${me?.shop?.distance_unit ?? "choose unit in Settings"})`}
                error={show("odometer")}
              >
                <Input {...inp("odometer")} inputMode="numeric" />
              </Field>
            </div>
          </fieldset>

          <fieldset disabled={busy} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <legend className="mb-3 text-base font-bold text-primary">Visit</legend>
            <div className="col-span-full">
              <Label htmlFor="qa-c">Concern</Label>
              <Textarea id="qa-c" rows={2} value={f.concern} onChange={set("concern")} />
            </div>
            <div>
              <Label>Wait type</Label>
              <Select value={f.waitType} onValueChange={(v) => setF({ ...f, waitType: v })}>
                <SelectTrigger aria-label="Wait type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="waiting">Waiting</SelectItem>
                  <SelectItem value="dropoff">Drop-off</SelectItem>
                  <SelectItem value="shuttle">Shuttle</SelectItem>
                  <SelectItem value="loaner">Loaner</SelectItem>
                  <SelectItem value="tow">Tow-in</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="qa-k">Key tag</Label>
              <Input id="qa-k" value={f.keytag} onChange={set("keytag")} />
            </div>
            <div className="col-span-full space-y-1.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Label htmlFor="qa-eta" className="font-semibold text-foreground">
                  Promised pickup
                </Label>
                {etaSummary && (
                  <span className="text-xs font-mono font-semibold text-primary">{etaSummary}</span>
                )}
              </div>
              <Input
                id="qa-eta"
                type="datetime-local"
                value={f.eta}
                onChange={set("eta")}
                aria-invalid={!!show("eta")}
                className={cn(show("eta") && "border-destructive focus-visible:ring-destructive")}
              />
              {/* Preset quick buttons */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-muted-foreground mr-1">Presets:</span>
                {new Date().getHours() < 17 && (
                  <button
                    type="button"
                    onClick={() => setF({ ...f, eta: getPresetDatetime("today5pm") })}
                    className="min-h-11 rounded-md border border-input bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                  >
                    Today 5 PM
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setF({ ...f, eta: getPresetDatetime("tomorrow12pm") })}
                  className="min-h-11 rounded-md border border-input bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  Tomorrow 12 PM
                </button>
                <button
                  type="button"
                  onClick={() => setF({ ...f, eta: getPresetDatetime("tomorrow5pm") })}
                  className="min-h-11 rounded-md border border-input bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  Tomorrow 5 PM
                </button>
                <button
                  type="button"
                  onClick={() => setF({ ...f, eta: getPresetDatetime("in2days") })}
                  className="min-h-11 rounded-md border border-input bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  In 2 Days
                </button>
                <button
                  type="button"
                  onClick={() => setF({ ...f, eta: getPresetDatetime("2h") })}
                  className="min-h-11 rounded-md border border-input bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  +2 Hours
                </button>
                <button
                  type="button"
                  onClick={() => setF({ ...f, eta: getPresetDatetime("4h") })}
                  className="min-h-11 rounded-md border border-input bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  +4 Hours
                </button>
              </div>
              {show("eta") && (
                <p id="qa-eta-err" className="text-xs text-destructive">
                  {show("eta")}
                </p>
              )}
            </div>
          </fieldset>
          {submitted && Object.keys(errors).length > 0 && (
            <p role="alert" className="text-sm text-destructive">
              Fix the highlighted fields to check in.
            </p>
          )}
          <section
            aria-label="Check-in summary"
            className="space-y-1 rounded-md border p-3 text-sm"
          >
            <p>
              <strong>{customer ? "Existing customer" : "New customer"}</strong>
              {" · "}
              {customer
                ? `${customer.first_name} ${customer.last_name}`
                : `${f.firstName} ${f.lastName}`}
              {" · "}•••• {(customer?.phone_mobile ?? f.phone).replace(/\D/g, "").slice(-4)}
            </p>
            <p>
              <strong>{vehicleId === "new" ? "New vehicle" : "Existing vehicle"}</strong>
              {" · "}
              {vehicleId === "new"
                ? [f.year, f.make, f.model, f.plate].filter(Boolean).join(" ")
                : (garage
                    .filter((v) => v.id === vehicleId)
                    .map((v) =>
                      [v.year, v.make, v.model, v.license_plate].filter(Boolean).join(" "),
                    )[0] ??
                  (garageQuery.isPending ? "Loading selected vehicle…" : "Vehicle unavailable"))}
            </p>
          </section>
          <DialogFooter className="sticky -bottom-5 border-t bg-surface py-3 max-sm:grid max-sm:grid-cols-2 [&_p]:col-span-full [&_p]:row-start-1">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            {!me?.shop?.country_code && (
              <p className="text-xs text-destructive">
                Choose your shop country in Settings before checking in a vehicle.
              </p>
            )}
            <Button
              type="submit"
              disabled={busy || missingVehicle || blockedByActive || !me?.shop?.country_code}
            >
              {busy ? "Checking in…" : "Check in"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

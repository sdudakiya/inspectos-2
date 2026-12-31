import { Link } from "@tanstack/react-router";
import { activeVehicleOrderQuery } from "@/lib/shop-data";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import type { CountryCode } from "libphonenumber-js";
import { useAuth } from "@/lib/auth-context";
import { toE164 } from "@/lib/phone";
import { parseAppError } from "@/lib/errors";
import type { BoardOrder } from "@/lib/shop-data";
import { Field, inputClass } from "./ActionForm";

export function CorrectOrderIdentity({ order }: { order: BoardOrder }) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [customer, setCustomer] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const cache = useQueryClient();
  const { me } = useAuth();
  const normalizedPhone = toE164(phone, me?.shop?.country_code as CountryCode | undefined);
  const unchanged = order.customer_id === customer && order.vehicle_id === vehicle;
  const conflict = useQuery(
    activeVehicleOrderQuery(
      open && !unchanged ? (order.shop_id ?? undefined) : undefined,
      vehicle,
      order.id ?? undefined,
    ),
  );
  const customers = useQuery({
    queryKey: ["correction-customers", order.shop_id, normalizedPhone],
    enabled: open && !!normalizedPhone,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("id, first_name, last_name, phone_mobile")
        .eq("shop_id", order.shop_id!)
        .eq("phone_mobile", normalizedPhone!);
      if (error) throw error;
      return data;
    },
  });
  const vehicles = useQuery({
    queryKey: ["correction-vehicles", order.shop_id, customer],
    enabled: open && !!customer,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vehicles")
        .select("id, year, make, model, license_plate")
        .eq("shop_id", order.shop_id!)
        .eq("customer_id", customer);
      if (error) throw error;
      return data;
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) {
          setPhone("");
          setCustomer("");
          setVehicle("");
          setReason("");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Correct check-in identity
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Correct check-in identity</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Choose the correct existing customer and vehicle. Orders with service evidence or customer
          access must be preserved and replaced with a new order.
        </p>
        <Field label="Customer phone">
          <input
            className={inputClass}
            type="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setCustomer("");
              setVehicle("");
            }}
          />
        </Field>
        <Field label="Customer">
          <select
            className={inputClass}
            value={customer}
            onChange={(e) => {
              setCustomer(e.target.value);
              setVehicle("");
            }}
          >
            <option value="">Choose customer</option>
            {customers.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.first_name} {c.last_name} · •••• {c.phone_mobile.slice(-4)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Vehicle">
          <select
            className={inputClass}
            value={vehicle}
            onChange={(e) => setVehicle(e.target.value)}
          >
            <option value="">Choose vehicle</option>
            {vehicles.data?.map((v) => (
              <option key={v.id} value={v.id}>
                {v.year} {v.make} {v.model} {v.license_plate}
              </option>
            ))}
          </select>
        </Field>
        {customers.isError || vehicles.isError ? (
          <p role="alert">Could not load matching records.</p>
        ) : null}
        {phone.trim() && !normalizedPhone && (
          <p className="text-sm">
            Enter a valid phone number. Include the country code for an international number.
          </p>
        )}
        {normalizedPhone && customers.data?.length === 0 && (
          <p className="text-sm">
            No customer matches this phone number. Check the number and country code.
          </p>
        )}
        {conflict.data && (
          <p role="alert" className="text-sm">
            This vehicle already has an open repair order.{" "}
            <Link
              to="/ro/$orderId"
              params={{ orderId: conflict.data.id }}
              onClick={() => setOpen(false)}
              className="text-primary underline"
            >
              Open RO #{conflict.data.roNumber}
            </Link>
          </p>
        )}
        <Field label="Reason for correction">
          <textarea
            className={inputClass}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Button
          disabled={
            busy ||
            !customer ||
            !vehicle ||
            unchanged ||
            !!conflict.data ||
            reason.trim().length < 3
          }
          onClick={async () => {
            setBusy(true);
            try {
              const { error } = await supabase.rpc("correct_order_identity", {
                p_order: order.id!,
                p_customer: customer,
                p_vehicle: vehicle,
                p_reason: reason,
                p_expected_version: order.row_version!,
              });
              if (error) throw error;
              await Promise.all([
                cache.invalidateQueries({ queryKey: ["order", order.id] }),
                cache.invalidateQueries({ queryKey: ["board"] }),
                cache.invalidateQueries({ queryKey: ["history", order.id] }),
              ]);
              setOpen(false);
              setPhone("");
              setCustomer("");
              setVehicle("");
              setReason("");
              toast.success("Check-in identity corrected");
            } catch (error) {
              toast.error(parseAppError(error).message);
              void conflict.refetch();
            } finally {
              setBusy(false);
            }
          }}
        >
          Save correction
        </Button>
      </DialogContent>
    </Dialog>
  );
}

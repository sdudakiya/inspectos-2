import type { CountryCode } from "libphonenumber-js";
import { toE164 } from "@/lib/phone";

export type CheckinFields = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  year: string;
  make: string;
  model: string;
  vin: string;
  odometer: string;
  eta: string;
};

/** Returns a map of field → error message. Customer/vehicle fields are skipped when an existing record is picked. */
export function validateCheckin(
  f: CheckinFields,
  opts: { existingCustomer: boolean; existingVehicle: boolean; country?: CountryCode },
  maxYear = new Date().getFullYear() + 1,
) {
  const e: Partial<Record<keyof CheckinFields, string>> = {};
  if (!opts.existingCustomer) {
    if (!f.firstName.trim()) e.firstName = "First name is required";
    if (!f.lastName.trim()) e.lastName = "Last name is required";
    if (!f.phone.trim()) e.phone = "Mobile number is required";
    else if (!toE164(f.phone, opts.country)) e.phone = "Enter a valid mobile number";
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()))
      e.email = "Enter a valid email";
  }
  if (!opts.existingVehicle) {
    const y = Number(f.year);
    if (!f.year.trim()) e.year = "Year is required";
    else if (!Number.isInteger(y) || y < 1900 || y > maxYear)
      e.year = `Year must be 1900–${maxYear}`;
    if (!f.make.trim()) e.make = "Make is required";
    if (!f.model.trim()) e.model = "Model is required";
    if (f.vin.trim() && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(f.vin.trim()))
      e.vin = "VIN must be 17 letters/numbers (no I, O, Q)";
    if (f.odometer.trim() && !/^\d+$/.test(f.odometer.trim())) e.odometer = "Whole number only";
  }
  if (f.eta.trim() && !/^\d+$/.test(f.eta.trim())) {
    const parsed = Date.parse(f.eta.trim());
    if (isNaN(parsed)) {
      e.eta = "Enter a valid promised date and time";
    }
  }
  return e;
}

export type QuickAddInitialData = {
  appointmentId?: string;
  customerId?: string;
  vehicleId?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  concern?: string;
  bayId?: string;
  promisedDate?: string;
};

export function appointmentCheckIn(appointment: {
  id: string;
  title: string;
  customer_id?: string | null;
  vehicle_id?: string | null;
  phone: string;
  note: string | null;
  bay_id: string | null;
  promised_pickup_at: string | null;
}): QuickAddInitialData {
  const [firstName, ...lastName] = appointment.title.trim().split(/\s+/);
  return {
    appointmentId: appointment.id,
    customerId: appointment.customer_id ?? undefined,
    vehicleId: appointment.vehicle_id ?? undefined,
    firstName,
    lastName: lastName.join(" "),
    phone: appointment.phone,
    concern: appointment.note ?? `Appointment: ${appointment.title}`,
    bayId: appointment.bay_id ?? undefined,
    promisedDate: appointment.promised_pickup_at ?? undefined,
  };
}

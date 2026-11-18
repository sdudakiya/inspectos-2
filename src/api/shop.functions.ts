import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { renderPreview } from "@/lib/whatsapp-templates";
import { WHATSAPP_LINK_ACTION } from "@/lib/whatsapp-links";

type DbError = { message: string; details?: string; hint?: string };
export type FnResult<T> = { ok: true; data: T } | { ok: false; error: DbError };
const fail = (e: {
  message: string;
  details?: string | null;
  hint?: string | null;
}): { ok: false; error: DbError } => ({
  ok: false,
  error: { message: e.message, details: e.details ?? undefined, hint: e.hint ?? undefined },
});

async function shopOf(supabase: SupabaseClient<Database>, userId: string): Promise<string | null> {
  const { data } = await supabase.from("profiles").select("shop_id").eq("id", userId).maybeSingle();
  return data?.shop_id ?? null;
}

const transitionInput = z.object({
  orderId: z.string().uuid(),
  statusId: z.string().uuid(),
  expectedVersion: z.number().int().optional(),
  etaMinutes: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 30)
    .optional(),
  partsVendorId: z.string().uuid().optional(),
  qcSignoff: z.boolean().optional(),
  notes: z.string().max(1000).optional(),
  technicianId: z.string().uuid().optional(),
  bayId: z.string().uuid().optional(),
});

export const transitionOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: z.infer<typeof transitionInput>) => transitionInput.parse(d))
  .handler(
    async ({ data, context }): Promise<FnResult<{ version: number; notified: string | null }>> => {
      const { data: res, error } = await context.supabase.rpc("transition_order", {
        p_order: data.orderId,
        p_status: data.statusId,
        p_expected_version: data.expectedVersion,
        p_eta_minutes: data.etaMinutes,
        p_parts_vendor: data.partsVendorId,
        p_qc_signoff: data.qcSignoff ?? false,
        p_notes: data.notes,
        p_technician: data.technicianId,
        p_bay: data.bayId,
      });
      if (error) return fail(error);
      const r = res as { version: number };
      return {
        ok: true,
        data: {
          version: r.version,
          notified: null,
        },
      };
    },
  );

const quickAddInput = z.object({
  customer: z.object({
    id: z.string().uuid().optional(),
    firstName: z.string().max(100).optional(),
    lastName: z.string().max(100).optional(),
    phoneMobile: z.string().max(20).optional(),
    email: z.string().email().max(255).optional().or(z.literal("")),
    whatsappOptIn: z.boolean().optional(),
  }),
  vehicle: z.object({
    id: z.string().uuid().optional(),
    year: z.number().int().min(1900).max(2100).optional(),
    make: z.string().max(100).optional(),
    model: z.string().max(100).optional(),
    vin: z.string().max(17).optional(),
    licensePlate: z.string().max(20).optional(),
    odometerIn: z.number().int().min(0).optional(),
  }),
  concern: z.string().max(2000).optional(),
  keytag: z.string().max(50).optional(),
  waitType: z.enum(["waiting", "dropoff", "shuttle", "loaner", "tow"]).optional(),
  etaMinutes: z.number().int().min(0).optional(),
});

export const quickAddOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: z.infer<typeof quickAddInput>) => quickAddInput.parse(d))
  .handler(
    async ({ data, context }): Promise<FnResult<{ orderId: string; notified: string | null }>> => {
      const { data: orderId, error } = await context.supabase.rpc("quick_add_order", {
        p: data as never,
      });
      if (error) return fail(error);
      return { ok: true, data: { orderId: orderId as string, notified: null } };
    },
  );

const openingInput = z
  .object({
    customerId: z.string().uuid(),
    repairOrderId: z.string().uuid(),
    template: z.enum(["status_update", "checked_in", "vehicle_ready", "dvi_ready"]),
    update: z.string().trim().max(300).optional(),
    inspectionId: z.string().uuid().optional(),
  })
  .refine((d) => d.template !== "status_update" || !!d.update, "Enter a status update");

// This records a user's link click, never a provider send or delivery receipt.
export const recordWhatsAppOpening = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: z.infer<typeof openingInput>) => openingInput.parse(d))
  .handler(async ({ data, context }): Promise<FnResult<null>> => {
    const { data: allowed, error: permissionError } = await context.supabase.rpc("has_permission", {
      _perm: "messages.send",
    });
    if (permissionError) return fail(permissionError);
    if (!allowed) return { ok: false, error: { message: "FORBIDDEN" } };
    if (process.env.HOSTINGER_BACKEND_SECRET) {
      const { callCloudPortal } = await import("./cloud-backend.server");
      return callCloudPortal("opening", data, getRequest());
    }
    const shopId = await shopOf(context.supabase, context.userId);
    if (!shopId) return { ok: false, error: { message: "UNAUTHENTICATED" } };
    // Resolve the order with the caller's RLS before using the admin writer.
    const { data: order, error: orderError } = await context.supabase
      .from("board_orders")
      .select(
        "id, customer_id, customer_first_name, customer_phone, whatsapp_opt_in, vehicle_year, vehicle_make, vehicle_model",
      )
      .eq("id", data.repairOrderId)
      .eq("shop_id", shopId)
      .eq("customer_id", data.customerId)
      .maybeSingle();
    if (orderError) return fail(orderError);
    if (!order || !order.whatsapp_opt_in) {
      return {
        ok: false,
        error: { message: "FORBIDDEN", details: "Customer consent is required." },
      };
    }
    const { data: shop, error: shopError } = await context.supabase
      .from("shops")
      .select("name, phone_number")
      .eq("id", shopId)
      .single();
    if (shopError) return fail(shopError);
    const vars = {
      customer_name: order.customer_first_name ?? "",
      shop_name: shop.name,
      shop_phone: shop.phone_number || "the shop",
      vehicle:
        [order.vehicle_year, order.vehicle_make, order.vehicle_model].filter(Boolean).join(" ") ||
        "vehicle",
      ...(data.template === "status_update" ? { update: data.update! } : {}),
      whatsapp_action: WHATSAPP_LINK_ACTION,
    };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("messages").insert({
      shop_id: shopId,
      customer_id: data.customerId,
      repair_order_id: data.repairOrderId,
      sender_user_id: context.userId,
      template_key: data.template,
      template_vars: vars,
      body: renderPreview(data.template, vars),
      // Existing schema supports simulated: no provider message was sent.
      // The action metadata distinguishes actual link clicks in the history UI.
      delivery_status: "simulated",
    });
    if (!error && data.inspectionId) {
      const { data: inspection, error: readError } = await context.supabase
        .from("dvi_inspections")
        .select("id")
        .eq("id", data.inspectionId)
        .eq("repair_order_id", data.repairOrderId)
        .eq("shop_id", shopId)
        .maybeSingle();
      if (readError) return fail(readError);
      if (!inspection) return fail({ message: "NOT_FOUND" });
      const { error: shareError } = await context.supabase.rpc("record_inspection_share", {
        p_dvi: inspection.id,
      });
      if (shareError) return fail(shareError);
    }
    // Portal tokens/URLs are deliberately excluded from persisted history.
    return error ? fail(error) : { ok: true, data: null };
  });

export const sendInspection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { dviId: string }) => z.object({ dviId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<FnResult<{ portalUrl: string }>> => {
    const { data: res, error } = await context.supabase.rpc("dvi_send", { p_dvi: data.dviId });
    if (error) return fail(error);
    const r = res as { token: string; repairOrderId: string; customerId: string };
    const origin = new URL(getRequest().url).origin;
    const portalUrl = `${origin}/portal/${r.token}`;
    return { ok: true, data: { portalUrl } };
  });

const inviteInput = z.object({
  email: z.string().email().max(255),
  firstName: z.string().max(100),
  lastName: z.string().max(100),
  role: z.enum(["owner", "advisor", "technician", "parts_specialist"]),
  resend: z.boolean().optional(),
});

export const inviteStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: z.infer<typeof inviteInput>) => inviteInput.parse(d))
  .handler(async ({ data, context }): Promise<FnResult<{ emailed: boolean }>> => {
    if (process.env.HOSTINGER_BACKEND_SECRET) {
      const { callCloudPortal } = await import("./cloud-backend.server");
      return callCloudPortal("invite", data, getRequest());
    }
    const shopId = await shopOf(context.supabase, context.userId);
    if (!shopId) return { ok: false, error: { message: "UNAUTHENTICATED" } };
    const { data: allowed, error: permissionError } = await context.supabase.rpc("has_permission", {
      _perm: "staff.manage",
    });
    if (permissionError) return fail(permissionError);
    if (!allowed) return { ok: false, error: { message: "FORBIDDEN" } };
    if (data.resend) {
      const { data: existing, error } = await context.supabase
        .from("staff_invites")
        .select("id")
        .eq("shop_id", shopId)
        .eq("email", data.email.toLowerCase())
        .maybeSingle();
      if (error) return fail(error);
      if (!existing) return { ok: false, error: { message: "NOT_FOUND" } };
    } else {
      const { error } = await context.supabase.from("staff_invites").insert({
        shop_id: shopId,
        email: data.email.toLowerCase(),
        first_name: data.firstName,
        last_name: data.lastName,
        role: data.role,
        invited_by: context.userId,
      });
      if (error) return fail(error);
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const origin = new URL(getRequest().url).origin;
    const { error: invErr } = await supabaseAdmin.auth.admin.inviteUserByEmail(data.email, {
      redirectTo: `${origin}/reset-password`,
      data: { first_name: data.firstName, last_name: data.lastName },
    });
    if (invErr) console.error("Invite email failed", invErr.message);
    return { ok: true, data: { emailed: !invErr } };
  });

export const createServiceLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { orderId: string }) => z.object({ orderId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<FnResult<{ portalUrl: string }>> => {
    const { data: result, error } = await context.supabase.rpc("create_service_link", {
      p_order: data.orderId,
    });
    if (error) return fail(error);
    const { token } = result as { token: string };
    return { ok: true, data: { portalUrl: `${new URL(getRequest().url).origin}/portal/${token}` } };
  });

const assignAdvisorInput = z.object({
  orderId: z.string().uuid(),
  advisorId: z.string().uuid().nullable(),
});

export const assignAdvisor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: z.infer<typeof assignAdvisorInput>) => assignAdvisorInput.parse(d))
  .handler(async ({ data, context }): Promise<FnResult<null>> => {
    const shopId = await shopOf(context.supabase, context.userId);
    if (!shopId) return { ok: false, error: { message: "UNAUTHENTICATED" } };

    const { data: allowed, error: permError } = await context.supabase.rpc("has_permission", {
      _perm: "ro.transition",
    });
    if (permError) return fail(permError);
    if (!allowed) return { ok: false, error: { message: "FORBIDDEN" } };

    if (data.advisorId) {
      const { data: adv, error: advErr } = await context.supabase
        .from("profiles")
        .select("id")
        .eq("id", data.advisorId)
        .eq("shop_id", shopId)
        .eq("is_active", true)
        .maybeSingle();
      if (advErr) return fail(advErr);
      if (!adv) return { ok: false, error: { message: "NOT_FOUND", details: "Advisor not found" } };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: updErr } = await supabaseAdmin
      .from("repair_orders")
      .update({ service_advisor_id: data.advisorId })
      .eq("id", data.orderId)
      .eq("shop_id", shopId);
    if (updErr) return fail(updErr);

    await supabaseAdmin.from("audit_events").insert({
      shop_id: shopId,
      repair_order_id: data.orderId,
      user_id: context.userId,
      event_type: "ADVISOR_ASSIGNED",
      payload: { advisorId: data.advisorId },
    });

    return { ok: true, data: null };
  });

const updateProfileInput = z.object({
  firstName: z.string().trim().min(1, "First name cannot be empty").max(100),
  lastName: z.string().trim().max(100).optional().default(""),
});

export const updateProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: z.infer<typeof updateProfileInput>) => updateProfileInput.parse(d))
  .handler(async ({ data, context }): Promise<FnResult<{ firstName: string; lastName: string }>> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({
        first_name: data.firstName,
        last_name: data.lastName ?? "",
      })
      .eq("id", context.userId);
    if (error) return fail(error);

    try {
      await supabaseAdmin.auth.admin.updateUserById(context.userId, {
        user_metadata: {
          first_name: data.firstName,
          last_name: data.lastName ?? "",
          full_name: `${data.firstName} ${data.lastName ?? ""}`.trim(),
        },
      });
    } catch {
      // Non-critical if auth metadata sync is delayed
    }

    return { ok: true, data: { firstName: data.firstName, lastName: data.lastName ?? "" } };
  });


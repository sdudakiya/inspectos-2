import type { SupabaseClient } from "npm:@supabase/supabase-js@2.118.0";
import { DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, validDocumentBytes } from "./document-file.ts";
import { z } from "npm:zod@3.25.76";
import { renderPreview } from "./whatsapp-templates.ts";
const WHATSAPP_LINK_ACTION = "whatsapp_link_opened";
type StaffContext = { supabase: SupabaseClient; userId: string };
const fail = (error: unknown) => ({ ok: false, error });
async function shopOf(client: SupabaseClient) {
  const { data } = await client.rpc("current_shop_id");
  return data;
}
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
const inviteInput = z.object({
  email: z.string().email().max(255),
  firstName: z.string().max(100),
  lastName: z.string().max(100),
  role: z.enum(["owner", "advisor", "technician", "quality_analyst", "parts_specialist"]),
  resend: z.boolean().optional(),
});

export async function recordOpening(
  input: unknown,
  context: StaffContext,
  supabaseAdmin: SupabaseClient,
  origin: string,
) {
  const data = openingInput.parse(input);
  const { data: allowed, error: permissionError } = await context.supabase.rpc("has_permission", {
    _perm: "messages.send",
  });
  if (permissionError) return fail(permissionError);
  if (!allowed) return { ok: false, error: { message: "FORBIDDEN" } };
  const shopId = await shopOf(context.supabase);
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
}
export async function invite(
  input: unknown,
  context: StaffContext,
  supabaseAdmin: SupabaseClient,
  origin: string,
) {
  const data = inviteInput.parse(input);
  const shopId = await shopOf(context.supabase);
  if (!shopId) return { ok: false, error: { message: "UNAUTHENTICATED" } };
  const { data: allowed, error: permissionError } = await context.supabase.rpc("has_permission", {
    _perm: "staff.manage",
  });
  if (permissionError) return fail(permissionError);
  if (!allowed) return { ok: false, error: { message: "FORBIDDEN" } };
  const communication = await context.supabase.rpc("admin_read", { section: "runtime" });
  if (communication.error) return fail(communication.error);
  const policy = communication.data as { settings?: { Communication?: { email?: boolean } } };
  if (policy?.settings?.Communication?.email === false) return fail({ message: "EMAIL_DISABLED" });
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
  const { error: invErr } = await supabaseAdmin.auth.admin.inviteUserByEmail(data.email, {
    redirectTo: `${origin}/reset-password`,
    data: { first_name: data.firstName, last_name: data.lastName },
  });
  if (invErr) console.error("Invite email failed", invErr.message);
  return { ok: true, data: { emailed: !invErr } };
}
const documentInput = z.object({
  id: z.string().uuid(),
  orderId: z.string().uuid(),
  title: z.string().trim().min(1).max(150),
  purpose: z.enum(["inspection", "estimate", "invoice", "completion", "other"]),
  contentType: z.enum(DOCUMENT_TYPES),
  base64: z
    .string()
    .max(Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export async function uploadDocument(
  input: unknown,
  context: StaffContext,
  supabaseAdmin: SupabaseClient,
) {
  const data = documentInput.parse(input);
  const { data: allowed, error: permissionError } = await context.supabase.rpc("has_permission", {
    _perm: "dvi.edit",
  });
  if (permissionError || !allowed)
    return { ok: false as const, message: "You do not have permission to share documents." };
  const { data: order, error: orderError } = await context.supabase
    .from("repair_orders")
    .select("id,shop_id")
    .eq("id", data.orderId)
    .maybeSingle();
  if (orderError || !order) return { ok: false as const, message: "Repair order not found." };
  const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
  if (!validDocumentBytes(bytes, data.contentType))
    return {
      ok: false as const,
      message: "Choose a valid PDF, JPEG, PNG or WebP file up to 10 MB.",
    };
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const { data: existing, error: existingError } = await context.supabase
    .from("service_documents")
    .select("id,content_hash,repair_order_id,title,purpose")
    .eq("id", data.id)
    .maybeSingle();
  if (existingError)
    return { ok: false as const, message: "Could not check the upload. Please retry." };
  if (existing)
    return existing.content_hash === hash &&
      existing.repair_order_id === data.orderId &&
      existing.title === data.title &&
      existing.purpose === data.purpose
      ? { ok: true as const }
      : { ok: false as const, message: "This upload changed. Select the file again." };
  const extension = data.contentType === "application/pdf" ? "pdf" : data.contentType.split("/")[1];
  const key = `${order.shop_id}/${order.id}/${data.id}-${hash}.${extension}`;
  const { error: uploadError } = await supabaseAdmin.storage
    .from("service-documents")
    .upload(key, bytes, { contentType: data.contentType, upsert: false });
  // A retry after a lost response may find the exact content-addressed object.
  if (
    uploadError &&
    !["Duplicate", "409"].includes(String((uploadError as { statusCode?: string }).statusCode)) &&
    !uploadError.message.toLowerCase().includes("already exists")
  )
    return { ok: false as const, message: "Upload failed. Check your connection and retry." };
  const { error } = await supabaseAdmin.rpc("register_service_document", {
    p_id: data.id,
    p_shop: order.shop_id,
    p_order: order.id,
    p_author: context.userId,
    p_title: data.title,
    p_purpose: data.purpose,
    p_key: key,
    p_type: data.contentType,
    p_size: bytes.length,
    p_hash: hash,
  });
  if (error) {
    // Do not delete an object after an uncertain commit; a retry is idempotent.
    return {
      ok: false as const,
      message: "File uploaded but registration could not be confirmed. Retry to finish sharing it.",
    };
  }
  return { ok: true as const };
}

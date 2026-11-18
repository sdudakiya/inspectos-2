import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, validDocumentBytes } from "@/lib/document-file";
const input = z.object({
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
export const uploadServiceDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: z.infer<typeof input>) => input.parse(data))
  .handler(async ({ data, context }) => {
    if (process.env.HOSTINGER_BACKEND_SECRET) {
      const { callCloudPortal } = await import("./cloud-backend.server");
      return callCloudPortal("document", data, getRequest());
    }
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
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const extension =
      data.contentType === "application/pdf" ? "pdf" : data.contentType.split("/")[1];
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
        message:
          "File uploaded but registration could not be confirmed. Retry to finish sharing it.",
      };
    }
    return { ok: true as const };
  });

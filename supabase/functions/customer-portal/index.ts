import { customerWorkflow } from "../_shared/customer-workflows.ts";
import { recordOpening, invite, uploadDocument } from "../_shared/staff-service.ts";
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { readPortal, approvePortal } from "../_shared/portal-service.ts";

const headers = {
  "content-type": "application/json",
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
};
Deno.serve(async (request: Request) => {
  const respond = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  const secret = Deno.env.get("HOSTINGER_BACKEND_SECRET");
  if (!secret || secret.length < 32) return respond({ error: "Backend is not configured" }, 503);
  const provided = request.headers.get("x-backend-secret") ?? "";
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(secret), digest(provided)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
  if (difference) return respond({ error: "Unauthorized" }, 401);
  try {
    const body = await request.text();
    if (body.length > 15000000) return respond({ error: "Request too large" }, 413);
    const { action, data } = JSON.parse(body);
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const rateLimit = async (args: {
      bucket: string;
      subject: string;
      windowSeconds: number;
      maxRequests: number;
    }) => {
      // Fixed policy comes from portal-service, never caller-controlled limits.
      const { data: allowed, error } = await admin.rpc("consume_api_rate_limit", {
        p_bucket: args.bucket,
        p_subject: `subject:${args.subject}`,
        p_window_seconds: args.windowSeconds,
        p_max_requests: args.maxRequests,
      });
      if (error) {
        console.error("[CloudPortal] rate limit failed", { code: error.code });
        return "unavailable";
      }
      return allowed ? "allowed" : "limited";
    };
    if (["document", "opening", "invite"].includes(action)) {
      const authorization = request.headers.get("authorization") ?? "";
      const bearer = /^Bearer ([^\s,]+)$/.exec(authorization)?.[1];
      if (!bearer) return respond({ error: "Unauthorized" }, 401);
      const { data: userData, error: authError } = await admin.auth.getUser(bearer);
      if (authError || !userData.user) return respond({ error: "Unauthorized" }, 401);
      const scoped = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        {
          global: {
            headers: {
              Authorization: authorization,
              ...Object.fromEntries(
                ["x-shop-id", "x-support-id"].flatMap((key) => {
                  const v = request.headers.get(key);
                  return v ? [[key, v]] : [];
                }),
              ),
            },
          },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      );
      const context = { supabase: scoped, userId: userData.user.id };
      if (action === "document") return respond(await uploadDocument(data, context, admin));
      if (action === "opening") return respond(await recordOpening(data, context, admin, ""));
      const origin = new URL(Deno.env.get("APP_ORIGIN")!);
      if (origin.protocol !== "https:")
        return respond({ error: "Invalid application origin" }, 503);
      return respond(await invite(data, context, admin, origin.origin));
    }
    if (action === "customer_workflow")
      return respond(
        await customerWorkflow(
          data,
          (name, args) => admin.rpc(name, args),
          (token, read) =>
            rateLimit({
              bucket: read ? "portal_workflow_read" : "portal_workflow",
              subject: token,
              windowSeconds: 3600,
              maxRequests: read ? 240 : 60,
            }),
        ),
      );
    if (action === "read") return respond(await readPortal(data, request, admin, rateLimit));
    if (action === "approve") return respond(await approvePortal(data, request, admin, rateLimit));
    return respond({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("[CloudPortal] request failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
    return respond(
      {
        ok: false,
        message: "The service record is temporarily unavailable. Please try again shortly.",
      },
      500,
    );
  }
});

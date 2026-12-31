import { supabaseAdmin } from "@/integrations/supabase/client.server";

type RateLimitResult = "allowed" | "limited" | "unavailable";

/**
 * Apply a shared fixed-window limit using a SHA-256 subject digest in Postgres.
 * The edge proxy must overwrite the forwarded-IP header used here.
 */
export async function checkRequestRateLimit(args: {
  request: Request;
  bucket:
    | "portal_read"
    | "portal_authorize"
    | "whatsapp_webhook"
    | "portal_workflow"
    | "portal_workflow_read";
  subject?: string;
  windowSeconds: number;
  maxRequests: number;
}): Promise<RateLimitResult> {
  const forwardedIp =
    args.request.headers.get("cf-connecting-ip") ??
    args.request.headers.get("x-real-ip") ??
    args.request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const subjects = [`ip:${forwardedIp}`];
  if (args.subject) subjects.push(`subject:${args.subject}`);

  for (const subject of subjects) {
    try {
      const { data, error } = await supabaseAdmin.rpc("consume_api_rate_limit", {
        p_bucket: args.bucket,
        p_subject: subject,
        p_window_seconds: args.windowSeconds,
        p_max_requests: args.maxRequests,
      });
      if (error) {
        console.error("[RateLimit] Database check failed", {
          bucket: args.bucket,
          code: error.code,
        });
        return "unavailable";
      }
      if (!data) return "limited";
    } catch (error) {
      console.error("[RateLimit] Client initialization failed", {
        bucket: args.bucket,
        errorName: error instanceof Error ? error.name : "unknown",
      });
      return "unavailable";
    }
  }
  return "allowed";
}

import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { customerWorkflow } from "../../supabase/functions/_shared/customer-workflows";
const input = z.object({
  action: z.enum(["conversation", "replacement", "collection", "billing"]),
  token: z.string().max(100),
  body: z.string().max(2000).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  phone: z.string().max(30).optional(),
  start: z.string().datetime().optional(),
});
export const customerOperation = createServerFn({ method: "POST" })
  .validator((data: z.infer<typeof input>) => input.parse(data))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    setResponseHeader("Referrer-Policy", "no-referrer");
    const request = getRequest();
    if (process.env.HOSTINGER_BACKEND_SECRET) {
      const { callCloudPortal } = await import("./cloud-backend.server");
      return callCloudPortal("customer_workflow", data, request);
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { checkRequestRateLimit } = await import("./rate-limit.server");
    return customerWorkflow(
      data,
      (name, args) => supabaseAdmin.rpc(name, args as never),
      (token, read) =>
        checkRequestRateLimit({
          request,
          bucket: read ? "portal_workflow_read" : "portal_workflow",
          subject: token,
          windowSeconds: 3600,
          maxRequests: read ? 240 : 60,
        }),
    );
  });

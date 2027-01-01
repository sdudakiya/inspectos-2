import { createFileRoute } from "@tanstack/react-router";
import { healthResponse } from "@/api/health.functions";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: () =>
        healthResponse(async () => {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { error } = await supabaseAdmin
            .from("shops")
            .select("id")
            .limit(1)
            .abortSignal(AbortSignal.timeout(5_000));

          if (error) throw error;
        }),
    },
  },
});

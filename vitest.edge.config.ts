import { defineConfig } from "vitest/config";

// Resolve Deno npm: imports to installed packages for local handler tests.
export default defineConfig({
  resolve: {
    alias: {
      "npm:zod@3.25.76": "zod",
      "npm:@supabase/supabase-js@2.118.0": "@supabase/supabase-js",
    },
  },
  test: {
    environment: "node",
    include: ["supabase/functions/**/*.test.ts"],
  },
});

import tailwind from "@tailwindcss/vite";
import { workshop } from "./tests/browser/workshop";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import react from "@vitejs/plugin-react";
import path from "node:path";
export default defineConfig({
  plugins: [react(), tailwind()],
  server: { preTransformRequests: false },
  optimizeDeps: {
    include: [
      "@testing-library/jest-dom/vitest",
      "@testing-library/react",
      "aria-query",
      "@radix-ui/react-tabs",
      "@radix-ui/react-switch",
      "@testing-library/react/pure",
    ],
    exclude: ["@tanstack/react-start", "@tanstack/react-start/server"],
  },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    globals: true,
    setupFiles: ["tests/browser/setup.ts"],
    include: [
      "tests/browser/workshop.test.tsx",
      "tests/browser/workshop-journey.test.tsx",
      "tests/browser/admin.test.tsx",
      "tests/browser/quality.test.tsx",
      "src/test/{audit-workflows,offline-sync,auth-recovery,customer-workflows}.test.{ts,tsx}",
    ],
    browser: {
      commands: { workshop },
      enabled: true,
      provider: playwright(
        process.env.CHROME_CHANNEL
          ? { launchOptions: { channel: process.env.CHROME_CHANNEL } }
          : {},
      ),
      headless: true,
      instances: [{ browser: "chromium", viewport: { width: 390, height: 844 } }],
      screenshotFailures: false,
    },
  },
});

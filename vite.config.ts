// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { readFileSync } from "node:fs";

export default defineConfig({
  vite: {
    plugins: [
      {
        name: "claritauto-release-notices",
        apply: "build",
        generateBundle() {
          if (this.environment.name !== "client") return;
          // Keep internal declarations and unsigned customer agreements out of public assets.
          const documents = {
            "license.txt": "LICENSE",
            "notice.txt": "NOTICE",
            "third-party-notices.txt": "THIRD-PARTY-NOTICES.md",
            "OFL-Barlow.txt": "src/assets/fonts/OFL-Barlow.txt",
            "OFL-DMSans.txt": "src/assets/fonts/OFL-DMSans.txt",
          };
          for (const [name, path] of Object.entries(documents)) {
            this.emitFile({
              type: "asset",
              fileName: "legal/" + name,
              source: readFileSync(path),
            });
          }
        },
      },
    ],
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});

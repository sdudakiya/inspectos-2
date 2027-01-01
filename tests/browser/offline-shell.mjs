import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const port = 43187;
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [".output/server/index.mjs"], {
  env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
  stdio: "ignore",
});
let browser;

try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`${origin}/offline-recovery`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // The production server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert(ready, "production server did not start");

  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const shellResponse = await fetch(`${origin}/offline-recovery`);
  const shellHtml = await shellResponse.text();
  assert.equal(shellResponse.status, 200);
  assert(!shellHtml.includes("customer_first_name"), "shell must not contain customer data");
  assert(!shellHtml.includes("portalToken"), "shell must not contain portal data");

  await page.goto(`${origin}/offline-recovery`, { waitUntil: "networkidle" });
  await page.evaluate(async (timeoutMs) => {
    const withTimeout = (promise, message) => {
      let timer;
      return Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
      ]).finally(() => clearTimeout(timer));
    };
    await withTimeout(navigator.serviceWorker.ready, "service worker did not become ready");
    if (!navigator.serviceWorker.controller) {
      const controller = new Promise((resolve) => {
        const check = () => {
          if (!navigator.serviceWorker.controller) return;
          navigator.serviceWorker.removeEventListener("controllerchange", check);
          resolve();
        };
        navigator.serviceWorker.addEventListener("controllerchange", check);
        check();
      });
      await withTimeout(
        controller,
        "service worker did not control the page",
      );
    }
  }, 15000);
  const precache = await page.evaluate(async () => {
    const names = await caches.keys();
    const name = names.find((candidate) => candidate.startsWith("claritauto-public-"));
    const cache = await caches.open(name);
    const paths = (await cache.keys()).map((request) => new URL(request.url).pathname);
    return {
      hasShell: paths.includes("/offline-recovery"),
      assetCount: paths.filter((path) => path.startsWith("/assets/")).length,
    };
  });
  assert(precache.hasShell, "service worker must precache the recovery document");
  assert(precache.assetCount >= 10, "service worker must precache the shell's app assets");

  await context.setOffline(true);
  const workshopPath = "/app/11111111-1111-4111-8111-111111111111/board";
  await page.goto(`${origin}${workshopPath}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Your app is available offline" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/offline-recovery");
  assert.equal(new URL(page.url()).searchParams.get("returnTo"), workshopPath);
  assert.deepEqual(pageErrors, []);
  process.stdout.write(
    "PASS: installed app opens cached offline recovery and preserves the retry path\n",
  );
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}

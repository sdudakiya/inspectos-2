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
  const userId = "22222222-2222-4222-8222-222222222222";
  const shopId = "11111111-1111-4111-8111-111111111111";
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((offlineUserId) => {
    const encode = (value) =>
      btoa(JSON.stringify(value)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
    const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: offlineUserId, exp: Math.floor(Date.now() / 1000) + 31_536_000 })}.offline-test`;
    const session = {
      access_token: token,
      token_type: "bearer",
      expires_in: 31_536_000,
      expires_at: Math.floor(Date.now() / 1000) + 31_536_000,
      refresh_token: "offline-browser-test",
      user: {
        id: offlineUserId,
        aud: "authenticated",
        role: "authenticated",
        email: "offline-test@example.invalid",
        app_metadata: { provider: "email", providers: ["email"] },
        user_metadata: {},
        created_at: new Date().toISOString(),
      },
    };
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (/^sb-.+-auth-token$/.test(key)) return JSON.stringify(session);
      return originalGetItem.call(this, key);
    };
  }, userId);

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
      await withTimeout(controller, "service worker did not control the page");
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

  await page.evaluate(
    async ({ offlineUserId, offlineShopId }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("claritauto-offline-board", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("snapshots", { keyPath: "key" });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction("snapshots", "readwrite");
        tx.objectStore("snapshots").put({
          key: JSON.stringify([offlineUserId, offlineShopId]),
          userId: offlineUserId,
          shopId: offlineShopId,
          shopName: "Offline Test Workshop",
          fetchedAt: Date.now(),
          orders: [
            {
              id: "33333333-3333-4333-8333-333333333333",
              roNumber: "RO-TEST-1",
              customerName: "Offline Test Customer",
              vehicle: "2024 Test Vehicle",
              status: "Inspection",
              updatedAt: null,
            },
          ],
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },
    { offlineUserId: userId, offlineShopId: shopId },
  );

  await context.setOffline(true);
  const workshopPath = `/app/${shopId}/board`;
  await page.goto(`${origin}${workshopPath}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Your app is available offline" }).waitFor();
  await page
    .getByRole("heading", { name: "Recent repair orders from Offline Test Workshop" })
    .waitFor();
  await page.getByText("RO-TEST-1").waitFor();
  assert.equal(new URL(page.url()).pathname, "/offline-recovery");
  assert.equal(new URL(page.url()).searchParams.get("returnTo"), workshopPath);
  assert(await page.getByRole("button", { name: "Waiting for connection" }).isDisabled());
  await context.setOffline(false);
  await page.getByRole("heading", { name: "Retry your workshop page" }).waitFor();
  const retried = page.waitForRequest(
    (request) => request.isNavigationRequest() && request.url() === origin + workshopPath,
  );
  await page.getByRole("button", { name: "Retry workshop page" }).click();
  await retried;
  assert.deepEqual(pageErrors, []);
  process.stdout.write(
    "PASS: installed app restores a user/shop-scoped offline board snapshot and preserves the retry path\n",
  );
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}

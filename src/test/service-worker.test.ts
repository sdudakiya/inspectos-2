import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

function workerHarness(assetResponse?: Response) {
  const source = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
  const handlers = new Map<string, (event: unknown) => void>();
  const entries = new Map<string, Response>();
  const keyOf = (request: Request | string) =>
    typeof request === "string" ? request : request.url;
  const cache = {
    addAll: vi.fn(async () => undefined),
    match: vi.fn(async (request: Request | string) => entries.get(keyOf(request))),
    keys: vi.fn(async () => Array.from(entries.keys()).map((url) => new Request(url))),
    put: vi.fn(async (request: Request | string, response: Response) => {
      entries.set(keyOf(request), response);
    }),
    delete: vi.fn(async (request: Request | string) => entries.delete(keyOf(request))),
  };
  const caches = { open: vi.fn(async () => cache) };
  const workerGlobal = {
    location: { origin: "https://claritauto.test" },
    addEventListener: vi.fn((name: string, handler: (event: unknown) => void) => {
      handlers.set(name, handler);
    }),
    clients: { claim: vi.fn(async () => undefined) },
  };
  const fetch = vi.fn(async () => {
    if (!assetResponse) throw new Error("offline");
    return assetResponse;
  });
  runInNewContext(source, { self: workerGlobal, caches, fetch, URL, Response });
  return { handlers, cache, fetch };
}

async function interceptedResponse(handler: (event: unknown) => void, request: Partial<Request>) {
  let response: Promise<Response> | undefined;
  handler({ request, respondWith: (value: Promise<Response>) => (response = value) });
  return response;
}

it("caches successfully fetched fingerprinted app assets for offline route loads", async () => {
  const body = { ok: true, type: "basic", clone: () => body } as Response;
  const { handlers, cache, fetch } = workerHarness(body);
  const handler = handlers.get("fetch");
  expect(handler).toBeDefined();
  const request = new Request("https://claritauto.test/assets/ro-page.a1b2c3.js");

  await (await interceptedResponse(handler!, request))!;
  expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  expect(cache.put).toHaveBeenCalledExactlyOnceWith(request, body);

  const offline = workerHarness();
  const offlineHandler = offline.handlers.get("fetch");
  expect(offlineHandler).toBeDefined();
  const cached = { ok: true, type: "basic" } as Response;
  offline.cache.match.mockResolvedValueOnce(cached);
  expect(await interceptedResponse(offlineHandler!, request)).toBe(cached);
  expect(offline.fetch).not.toHaveBeenCalled();
});

it("evicts the oldest visited app asset after the cache reaches its limit", async () => {
  const response = { ok: true, type: "basic", clone: () => response } as Response;
  const { handlers, cache } = workerHarness(response);
  const handler = handlers.get("fetch");
  expect(handler).toBeDefined();
  const cached = { ok: true, type: "basic" } as Response;
  for (let index = 0; index < 128; index++)
    await cache.put(new Request(`https://claritauto.test/assets/chunk-${index}.js`), cached);

  const request = new Request("https://claritauto.test/assets/new-route.js");
  await interceptedResponse(handler!, request);

  expect(cache.delete).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: "https://claritauto.test/assets/chunk-0.js" }),
  );
});

it("does not cache private navigations or intercept API responses", async () => {
  const { handlers, cache } = workerHarness();
  const handler = handlers.get("fetch");
  expect(handler).toBeDefined();
  const apiRequest = {
    url: "https://claritauto.test/api/private",
    method: "GET",
    mode: "cors",
  } as Request;
  expect(await interceptedResponse(handler!, apiRequest)).toBeUndefined();

  const navigation = {
    url: "https://claritauto.test/app/shop/orders",
    method: "GET",
    mode: "navigate",
  } as Request;
  const offlinePage = { ok: true, type: "basic" } as Response;
  const redirected = (await interceptedResponse(handler!, navigation)) as Response;
  expect(redirected.status).toBe(302);
  expect(redirected.headers.get("location")).toBe(
    "https://claritauto.test/offline-recovery?offline=1&returnTo=%2Fapp%2Fshop%2Forders",
  );
  expect(cache.put).not.toHaveBeenCalled();
});

it("opens the cached data-free recovery shell for an offline recovery navigation", async () => {
  const { handlers, cache, fetch } = workerHarness();
  const handler = handlers.get("fetch");
  expect(handler).toBeDefined();
  const shell = { ok: true, type: "basic" } as Response;
  cache.match.mockResolvedValueOnce(shell);
  const request = {
    url: "https://claritauto.test/offline-recovery?returnTo=%2Fapp%2Fshop%2Forders",
    method: "GET",
    mode: "navigate",
  } as Request;
  expect(await interceptedResponse(handler!, request)).toBe(shell);
  expect(cache.match).toHaveBeenCalledWith("/offline-recovery");
  expect(fetch).toHaveBeenCalledOnce();
});

it("preloads the recovery route's public assets during service worker installation", async () => {
  const response = { ok: true, type: "basic" } as Response;
  const { handlers, cache, fetch } = workerHarness(response);
  const install = handlers.get("install");
  expect(install).toBeDefined();
  cache.match.mockResolvedValueOnce(
    new Response(
      '<link rel="modulepreload" href="/assets/app.js"><link rel="stylesheet" href="/assets/app.css">',
    ),
  );
  let completion: Promise<unknown> | undefined;
  install!({ waitUntil: (promise: Promise<unknown>) => (completion = promise) });
  await completion;
  expect(cache.addAll).toHaveBeenCalledWith(expect.arrayContaining(["/offline-recovery"]));
  expect(fetch).toHaveBeenCalledWith("https://claritauto.test/assets/app.js");
  expect(fetch).toHaveBeenCalledWith("https://claritauto.test/assets/app.css");
  expect(cache.put).toHaveBeenCalledTimes(2);
});

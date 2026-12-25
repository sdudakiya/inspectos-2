import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { serviceRecord } from "../../../src/test/fixtures/service-record";

const { rpc, createClient } = vi.hoisted(() => ({ rpc: vi.fn(), createClient: vi.fn() }));
vi.mock("npm:@supabase/supabase-js@2.118.0", () => ({ createClient }));
let handler: (request: Request) => Promise<Response>;
const secret = "x".repeat(64);
const env: Record<string, string> = {
  HOSTINGER_BACKEND_SECRET: secret,
  SUPABASE_URL: "https://cloud.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "managed-test-credential",
};
beforeAll(async () => {
  vi.stubGlobal("Deno", {
    env: { get: (key: string) => env[key] },
    serve: (callback: typeof handler) => {
      handler = callback;
    },
  });
  await import("./index");
});
beforeEach(() => {
  env.HOSTINGER_BACKEND_SECRET = secret;
  createClient.mockReset().mockReturnValue({ rpc });
  rpc.mockReset().mockImplementation(async (name: string) => ({
    error: null,
    data:
      name === "consume_api_rate_limit"
        ? true
        : name === "portal_get"
          ? {
              ...serviceRecord,
              items: serviceRecord.items.map((item) => ({ ...item, media: [] })),
              versions: [],
            }
          : [],
  }));
});
function request(action: string, providedSecret = secret) {
  return new Request("https://cloud.invalid/functions/v1/customer-portal", {
    method: "POST",
    headers: { "content-type": "application/json", "x-backend-secret": providedSecret },
    body: JSON.stringify({ action, data: { token: "a".repeat(43) } }),
  });
}
describe("Cloud portal handler", () => {
  it("denies incorrect shared secrets before creating an admin client", async () => {
    expect((await handler(request("read", "incorrect"))).status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
  });
  it("fails closed when the Cloud secret is missing", async () => {
    env.HOSTINGER_BACKEND_SECRET = "";
    expect((await handler(request("read"))).status).toBe(503);
    expect(createClient).not.toHaveBeenCalled();
  });
  it("resolves the customer token using credentials inside Cloud", async () => {
    const response = await handler(request("read"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, roNumber: serviceRecord.roNumber });
    expect(rpc).toHaveBeenCalledWith("portal_get", { p_token: "a".repeat(43) });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it("preserves collection status from the database in the customer service record", async () => {
    rpc.mockImplementation(async (name: string) => ({
      error: null,
      data:
        name === "consume_api_rate_limit"
          ? true
          : name === "portal_get"
            ? {
                ...serviceRecord,
                isComplete: true,
                isCollected: true,
                status: "Vehicle collected",
                items: [],
                versions: [],
              }
            : [],
    }));
    const response = await handler(request("read"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      isCollected: true,
      status: "Vehicle collected",
    });
  });
  it("requires a staff JWT for invitations even with the shared secret", async () => {
    expect((await handler(request("invite"))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects an unknown token without returning customer data", async () => {
    rpc.mockImplementation(async (name: string) => ({
      error: null,
      data: name === "consume_api_rate_limit" ? true : null,
    }));
    const response = await handler(request("read"));
    expect(await response.json()).toEqual({
      ok: false,
      message: "This link is not valid or has expired.",
    });
  });
});

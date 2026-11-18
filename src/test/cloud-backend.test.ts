import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callCloudPortal } from "@/api/cloud-backend.server";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://cloud.invalid/");
  vi.stubEnv("HOSTINGER_BACKEND_SECRET", "x".repeat(64));
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("managed backend transport", () => {
  it("forwards the staff JWT but not cookies or arbitrary caller headers", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await callCloudPortal(
      "invite",
      { email: "staff@example.com" },
      new Request("https://app.invalid", {
        headers: {
          authorization: "Bearer staff-jwt",
          cookie: "private=value",
          "x-backend-secret": "attacker",
        },
      }),
    );
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://cloud.invalid/functions/v1/customer-portal");
    const headers = new Headers(options.headers);
    expect(headers.get("authorization")).toBe("Bearer staff-jwt");
    expect(headers.get("x-backend-secret")).toBe("x".repeat(64));
    expect(headers.has("cookie")).toBe(false);
  });
  it("rejects a short bridge secret before contacting Cloud", async () => {
    vi.stubEnv("HOSTINGER_BACKEND_SECRET", "short");
    await expect(callCloudPortal("read", {}, new Request("https://app.invalid"))).rejects.toThrow(
      "at least 32 characters",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("does not return upstream error bodies containing internal diagnostics", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401, json: vi.fn() });
    await expect(callCloudPortal("read", {}, new Request("https://app.invalid"))).rejects.toThrow(
      "Managed portal returned 401",
    );
  });
});

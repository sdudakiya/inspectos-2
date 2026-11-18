import { beforeEach, describe, expect, it, vi } from "vitest";
const { rpc, sign, rate } = vi.hoisted(() => ({ rpc: vi.fn(), sign: vi.fn(), rate: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    validator: (validate: (data: unknown) => unknown) => ({
      handler: (handler: (args: unknown) => unknown) => async (args: { data: unknown }) =>
        handler({ ...args, data: validate(args.data) }),
    }),
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://test.invalid"),
  setResponseHeader: vi.fn(),
}));
vi.mock("@/api/rate-limit.server", () => ({ checkRequestRateLimit: rate }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc, storage: { from: () => ({ createSignedUrls: sign }) } },
}));
import { getPortal, authorizePortal } from "@/api/portal.functions";
import { serviceRecord } from "./fixtures/service-record";
import { APPROVAL_CONSENT } from "@/lib/portal";
const token = "a".repeat(43);
beforeEach(() => {
  vi.stubEnv("HOSTINGER_BACKEND_SECRET", "");
  rpc.mockReset();
  sign.mockReset();
  rate.mockReset().mockResolvedValue("allowed");
});
describe("server portal boundary", () => {
  it("loads the portal through Cloud without initializing a local admin client", async () => {
    vi.stubEnv("SUPABASE_URL", "https://cloud.invalid");
    vi.stubEnv("HOSTINGER_BACKEND_SECRET", "x".repeat(64));
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, ...serviceRecord }),
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect((await getPortal({ data: { token } })).ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://cloud.invalid/functions/v1/customer-portal",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ action: "read", data: { token } }),
          headers: expect.objectContaining({ "x-backend-secret": "x".repeat(64) }),
        }),
      );
      expect(rate).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it("submits approvals through Cloud without a local admin key", async () => {
    vi.stubEnv("SUPABASE_URL", "https://cloud.invalid");
    vi.stubEnv("HOSTINGER_BACKEND_SECRET", "x".repeat(64));
    const data = {
      token,
      inspectionId: serviceRecord.inspectionId!,
      decisions: [],
      signatureDataUrl: "typed:Asha Kumar",
      consentText: APPROVAL_CONSENT as typeof APPROVAL_CONSENT,
    };
    const result = { ok: true, approvedTotalCents: 0, declinedCount: 0 };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => result });
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await authorizePortal({ data })).toEqual(result);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://cloud.invalid/functions/v1/customer-portal",
        expect.objectContaining({ body: JSON.stringify({ action: "approve", data }) }),
      );
      expect(rate).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it("signs only token-resolved media and strips internal keys from the public payload", async () => {
    const raw = {
      ...serviceRecord,
      items: serviceRecord.items.map((item, index) => ({
        ...item,
        media:
          index === 0
            ? [
                {
                  id: item.media[0]!.id,
                  type: "image",
                  storageKey: "shop/allowed.jpg",
                  originalStorageKey: "shop/original.jpg",
                },
              ]
            : [],
      })),
    };
    rpc.mockImplementation((name: string) =>
      Promise.resolve({ data: name === "portal_get" ? raw : [], error: null }),
    );
    sign.mockResolvedValue({
      data: [
        { path: "shop/allowed.jpg", signedUrl: "https://test.invalid/photo" },
        { path: "shop/original.jpg", signedUrl: "https://test.invalid/original" },
      ],
      error: null,
    });
    const result = await getPortal({ data: { token } });
    expect(rpc).toHaveBeenCalledWith("portal_get", { p_token: token });
    expect(sign).toHaveBeenCalledWith(["shop/allowed.jpg", "shop/original.jpg"], 900);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain("storageKey");
    if (result.ok)
      expect(result.items[0]!.media[0]).toMatchObject({
        url: "https://test.invalid/photo",
        originalUrl: "https://test.invalid/original",
      });
  });
  it("does not read or sign anything when the request is rate limited", async () => {
    rate.mockResolvedValue("limited");
    expect((await getPortal({ data: { token } })).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
  it("binds authorization to the inspection displayed by the customer", async () => {
    rpc.mockResolvedValue({ data: { approvedTotalCents: 125000, declinedCount: 1 }, error: null });
    const result = await authorizePortal({
      data: {
        token,
        inspectionId: serviceRecord.inspectionId!,
        decisions: serviceRecord.items
          .filter((i) => i.condition !== "green")
          .map((item, index) => ({ itemId: item.id, approved: index === 0 })),
        signatureDataUrl: "typed:Asha Kumar",
        consentText: APPROVAL_CONSENT,
      },
    });
    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith(
      "authorize_estimate",
      expect.objectContaining({
        p_dvi: serviceRecord.inspectionId,
        p_signature: "typed:Asha Kumar",
        p_consent: APPROVAL_CONSENT,
      }),
    );
  });
  it("rejects duplicate decisions before contacting the authorization RPC", async () => {
    await expect(
      authorizePortal({
        data: {
          token,
          inspectionId: serviceRecord.inspectionId!,
          decisions: [
            { itemId: serviceRecord.items[0]!.id, approved: true },
            { itemId: serviceRecord.items[0]!.id, approved: true },
          ],
          signatureDataUrl: "typed:Asha Kumar",
          consentText: APPROVAL_CONSENT,
        },
      }),
    ).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
});

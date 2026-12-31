import { describe, expect, it, vi } from "vitest";
import { customerWorkflow } from "../../supabase/functions/_shared/customer-workflows";
const token = "a".repeat(43);
describe("customer workflow boundary", () => {
  it("rejects bad tokens and empty messages before any privileged call", async () => {
    const rpc = vi.fn();
    const limit = vi.fn();
    expect(
      (await customerWorkflow({ action: "conversation", token: "bad", body: "hello" }, rpc, limit))
        .ok,
    ).toBe(false);
    expect(
      (await customerWorkflow({ action: "conversation", token, body: "  " }, rpc, limit)).ok,
    ).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });
  it("fails closed when rate limiting is unavailable", async () => {
    const rpc = vi.fn();
    const result = await customerWorkflow(
      { action: "replacement", token, phone: "+919876543210" },
      rpc,
      async () => "unavailable",
    );
    expect(result.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("passes only token scoped fields to the conversation RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    expect(
      (
        await customerWorkflow(
          { action: "conversation", token, body: " Please explain ", rating: 5 },
          rpc,
          async () => "allowed",
        )
      ).ok,
    ).toBe(true);
    expect(rpc).toHaveBeenCalledWith("portal_conversation", {
      p_token: token,
      p_body: "Please explain",
      p_rating: 5,
    });
  });
  it("returns the same replacement response for matching and unknown records", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const result = await customerWorkflow(
      { action: "replacement", token, phone: "+919876543210" },
      rpc,
      async () => "allowed",
    );
    expect(result).toEqual({ ok: true, data: null });
  });
  it("does not expose database details on failure", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "SQL INTERNAL", details: "private customer" },
    });
    const result = await customerWorkflow({ action: "billing", token }, rpc, async () => "allowed");
    expect(JSON.stringify(result)).not.toContain("private customer");
    expect(result.ok).toBe(false);
  });
  it("rejects invalid booking dates and ratings", async () => {
    const rpc = vi.fn();
    const limit = vi.fn();
    expect(
      (await customerWorkflow({ action: "collection", token, start: "not a date" }, rpc, limit)).ok,
    ).toBe(false);
    expect(
      (
        await customerWorkflow(
          { action: "conversation", token, body: "Feedback", rating: 6 },
          rpc,
          limit,
        )
      ).ok,
    ).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});
it("09 never confirms an absent or different pickup", async () => {
  const start = "2027-01-01T10:00:00Z";
  for (const booking of [null, "2027-01-01T11:00:00Z", start]) {
    const result = await customerWorkflow(
      { action: "collection", token, start },
      async () => ({ data: { booking }, error: null }),
      async () => "allowed",
    );
    expect(result.ok).toBe(booking === start);
  }
});
it("34 polling uses a separate read quota from customer writes", async () => {
  const limit = vi.fn(async () => "allowed" as const);
  const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
  await customerWorkflow({ action: "conversation", token }, rpc, limit);
  await customerWorkflow({ action: "conversation", token, body: "hello" }, rpc, limit);
  await customerWorkflow(
    { action: "collection", token, start: "2027-01-01T10:00:00Z" },
    rpc,
    limit,
  );
  expect(limit.mock.calls).toEqual([
    [token, true],
    [token, false],
    [token, false],
  ]);
});

import { describe, expect, it, vi } from "vitest";
import { healthResponse } from "@/api/health.functions";

describe("health readiness response", () => {
  it("reports ready without caching when the database probe succeeds", async () => {
    const response = await healthResponse(async () => {});

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "ok" });
  });

  it("returns a generic unavailable response when the database probe fails", async () => {
    const response = await healthResponse(async () => {
      throw new Error("private database details");
    });

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).not.toContain("private database details");
    expect(JSON.parse(body)).toEqual({ status: "unavailable" });
  });
});

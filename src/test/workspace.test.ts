import { describe, expect, it } from "vitest";
import { scopeOf, destination } from "@/lib/workspace";
const shop = "12345678-1234-4000-8000-000000000001";
const visit = "12345678-1234-4000-8000-000000000002";
describe("workspace routing", () => {
  it("keeps a support URL distinct from the same workshop", () => {
    expect(scopeOf("/app/" + shop + "/support/" + visit + "/board")).toMatchObject({
      shop,
      visit,
      path: "/board",
    });
    expect(scopeOf("/app/" + shop + "/board")?.visit).toBeUndefined();
  });
  it.each([
    "//example.com",
    "/admin/../board",
    "/app/invalid/board",
    "/app/" + shop + "/admin",
    "/admin\\other",
    "/app/" + shop + "/support/no/board",
  ])("rejects unsafe destinations %s", (value) => expect(destination(value)).toBeUndefined());
  it.each([
    "/admin/access/roles",
    "/app/" + shop + "/ro/" + visit + "?tab=work",
    "/work",
    "/invite/" + visit,
  ])("keeps destination %s", (v) => expect(destination(v)).toBe(v));
});

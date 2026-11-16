import { describe, expect, it } from "vitest";
import {
  buildWhatsAppLink,
  isWhatsAppLinkOpening,
  WHATSAPP_LINK_ACTION,
} from "@/lib/whatsapp-links";

const vars = {
  customer_name: "Ana",
  shop_name: "A&B Auto",
  vehicle: "2021 Toyota Camry",
  shop_phone: "+14155552671",
  update: "Brakes ready & checked? ✓",
};

describe("WhatsApp click-to-chat", () => {
  it("uses international digits and preserves special characters through URL encoding", () => {
    const url = new URL(buildWhatsAppLink("+1 (415) 555-2671", "status_update", vars)!);
    expect(url.origin).toBe("https://wa.me");
    expect(url.pathname).toBe("/14155552671");
    expect(url.searchParams.get("text")).toBe(
      "Hi Ana, an update from A&B Auto on your 2021 Toyota Camry: Brakes ready & checked? ✓. Questions? Call +14155552671.",
    );
    expect([...url.searchParams.keys()]).toEqual(["text"]);
  });
  it.each([null, undefined, "", "4155552671", "+12", "javascript:alert(1)"])(
    "rejects invalid or ambiguous number %s",
    (phone) => {
      expect(buildWhatsAppLink(phone, "checked_in", vars)).toBeNull();
    },
  );
  it("includes the complete approval link in inspection messages", () => {
    const portal = "https://app.example.com/portal/secret-token";
    const url = new URL(buildWhatsAppLink("+14155552671", "dvi_ready", vars, portal)!);
    expect(url.searchParams.get("text")).toContain(`Review your inspection: ${portal}`);
    expect(buildWhatsAppLink("+14155552671", "dvi_ready", vars)).toBeNull();
    expect(buildWhatsAppLink("+14155552671", "dvi_ready", vars, "javascript:alert(1)")).toBeNull();
    expect(buildWhatsAppLink("+14155552671", "dvi_ready", vars, "invalid-url")).toBeNull();
  });
  it("distinguishes link openings from historical simulated or sent messages", () => {
    expect(isWhatsAppLinkOpening({ whatsapp_action: WHATSAPP_LINK_ACTION })).toBe(true);
    expect(isWhatsAppLinkOpening({})).toBe(false);
    expect(isWhatsAppLinkOpening(null)).toBe(false);
  });
});

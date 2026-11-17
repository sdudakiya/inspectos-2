import { describe, expect, it } from "vitest";
import { validDocumentBytes, MAX_DOCUMENT_BYTES } from "@/lib/document-file";
import { serviceReportHtml } from "@/lib/print-service-report";
import { serviceRecord } from "./fixtures/service-record";
import { formatMoney } from "@/lib/locale";
const bytes = (text: string) => new TextEncoder().encode(text);
describe("document validation and exports", () => {
  it("rejects MIME spoofing, empty, incomplete and oversized uploads", () => {
    expect(validDocumentBytes(bytes("<script>alert(1)</script>"), "application/pdf")).toBe(false);
    expect(validDocumentBytes(bytes("%PDF-1.7\ntruncated"), "application/pdf")).toBe(false);
    expect(validDocumentBytes(new Uint8Array(), "image/jpeg")).toBe(false);
    expect(validDocumentBytes(new Uint8Array(MAX_DOCUMENT_BYTES + 1), "application/pdf")).toBe(
      false,
    );
    expect(validDocumentBytes(bytes("%PDF-1.7\n%%EOF"), "application/pdf")).toBe(true);
    expect(validDocumentBytes(new Uint8Array([255, 216, 255, 224]), "image/jpeg")).toBe(true);
  });
  it("escapes customer text in printable reports and preserves recorded decisions and currency", () => {
    const html = serviceReportHtml({
      ...serviceRecord,
      customerName: "<script>bad()</script>",
      authorizedAt: "2026-11-17T10:30:00Z",
      items: serviceRecord.items.map((item, index) => ({
        ...item,
        customerApproved: index === 0 ? true : false,
      })),
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).toContain("Approved estimate: ₹1,250.00");
    expect(html).toContain("<strong>Declined</strong>");
    expect(html).toContain("Oil level");
    expect(html).not.toContain("/portal/");
  });
  it("does not assume dollars for a shop that has not selected a currency", () => {
    expect(formatMoney(10000, null)).toContain("currency not set");
    expect(formatMoney(10000, "GBP", "en-GB")).toBe("£100.00");
  });
});

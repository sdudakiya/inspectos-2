import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WhatsAppLinkButton } from "@/components/ro/WhatsAppLinkButton";
import type { BoardOrder } from "@/lib/shop-data";

const { record, errorToast } = vi.hoisted(() => ({ record: vi.fn(), errorToast: vi.fn() }));
vi.mock("@/api/shop.functions", () => ({ recordWhatsAppOpening: record }));
vi.mock("sonner", () => ({ toast: { error: errorToast } }));
const order = {
  id: "order",
  customer_id: "customer",
  customer_phone: "+14155552671",
  whatsapp_opt_in: true,
} as BoardOrder;
const vars = { customer_name: "Ana", shop_name: "Auto", vehicle: "Toyota", shop_phone: "the shop" };
let root: Root;
let container: HTMLDivElement;
async function show(overrides: Partial<BoardOrder> = {}) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <WhatsAppLinkButton order={{ ...order, ...overrides }} template="checked_in" vars={vars} />
      </QueryClientProvider>,
    );
  });
}
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  record.mockResolvedValue({ ok: true, data: null });
});
describe("WhatsApp link button", () => {
  it("opens a normal link without recording or sending anything on render, and permits reopening", async () => {
    await show();
    const link = container.querySelector("a")!;
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.getAttribute("href")).toMatch(/^https:\/\/wa.me\/14155552671\?text=/);
    expect(record).not.toHaveBeenCalled();
    link.addEventListener("click", (e) => e.preventDefault());
    await act(async () => {
      link.click();
    });
    expect(record).toHaveBeenCalledTimes(1);
    await act(async () => {
      link.click();
    });
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledWith({
      data: {
        customerId: "customer",
        repairOrderId: "order",
        template: "checked_in",
        update: undefined,
      },
    });
  });
  it.each([{ whatsapp_opt_in: false }, { customer_phone: "123" }])(
    "blocks links without consent or a valid number",
    async (overrides) => {
      await show(overrides);
      expect(container.querySelector("a")).toBeNull();
      expect(container.querySelector("button")).toBeDisabled();
      expect(record).not.toHaveBeenCalled();
    },
  );
  it("reports history failure without claiming that a message was sent", async () => {
    record.mockResolvedValue({ ok: false, error: { message: "FORBIDDEN" } });
    await show();
    const link = container.querySelector("a")!;
    link.addEventListener("click", (e) => e.preventDefault());
    await act(async () => {
      link.click();
    });
    expect(errorToast).toHaveBeenCalledWith(
      "WhatsApp link opened, but the action could not be saved to history.",
    );
  });
});

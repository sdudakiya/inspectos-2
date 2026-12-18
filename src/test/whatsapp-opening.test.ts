import { beforeEach, describe, expect, it, vi } from "vitest";

const { insert, adminFrom } = vi.hoisted(() => ({ insert: vi.fn(), adminFrom: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({ validator: () => ({ handler: (fn: unknown) => fn }) }),
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: adminFrom } }));
import { recordWhatsAppOpening } from "@/api/shop.functions";

const order = {
  id: "order",
  customer_id: "customer",
  customer_first_name: "Ana",
  whatsapp_opt_in: true,
  vehicle_year: 2021,
  vehicle_make: "Toyota",
  vehicle_model: "Camry",
};
function caller(allowed = true, visibleOrder: typeof order | null = order) {
  const queries: Record<string, ReturnType<typeof vi.fn>> = {};
  const from = vi.fn((table: string) => {
    const result =
      table === "profiles"
        ? { shop_id: "shop" }
        : table === "board_orders"
          ? visibleOrder
          : { name: "Auto", phone_number: "+14155552671" };
    const eq = vi.fn();
    const chain = {
      select: vi.fn(),
      eq,
      maybeSingle: vi.fn().mockResolvedValue({ data: result, error: null }),
      single: vi.fn().mockResolvedValue({ data: result, error: null }),
    };
    chain.select.mockReturnValue(chain);
    eq.mockReturnValue(chain);
    queries[table] = eq;
    return chain;
  });
  return {
    context: {
      supabase: {
        rpc: vi.fn(async (name: string) => ({
          data: name === "current_shop_id" ? "shop" : allowed,
          error: null,
        })),
        from,
      },
      userId: "staff",
    },
    queries,
  };
}
const invoke = recordWhatsAppOpening as unknown as (args: unknown) => Promise<{ ok: boolean }>;
const data = {
  customerId: "customer",
  repairOrderId: "order",
  template: "status_update",
  update: "Brakes complete",
};
beforeEach(() => {
  vi.clearAllMocks();
  adminFrom.mockReturnValue({ insert });
  insert.mockResolvedValue({ error: null });
});
describe("WhatsApp opening history authorization", () => {
  it("rejects callers without message permission before any admin write", async () => {
    const { context } = caller(false);
    expect((await invoke({ data, context })).ok).toBe(false);
    expect(context.supabase.from).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });
  it("requires an order in the caller's shop belonging to the requested customer", async () => {
    const { context, queries } = caller(true, null);
    expect((await invoke({ data, context })).ok).toBe(false);
    expect(queries.board_orders).toHaveBeenCalledWith("shop_id", "shop");
    expect(queries.board_orders).toHaveBeenCalledWith("customer_id", "customer");
    expect(insert).not.toHaveBeenCalled();
  });
  it("checks consent on the server", async () => {
    const { context } = caller(true, { ...order, whatsapp_opt_in: false });
    expect((await invoke({ data, context })).ok).toBe(false);
    expect(insert).not.toHaveBeenCalled();
  });
  it("records a link action without pretending it was sent or persisting portal secrets", async () => {
    const { context } = caller();
    expect((await invoke({ data: { ...data, template: "dvi_ready" }, context })).ok).toBe(true);
    const message = insert.mock.calls[0]![0];
    expect(message).toMatchObject({
      shop_id: "shop",
      customer_id: "customer",
      sender_user_id: "staff",
      delivery_status: "simulated",
      template_vars: { whatsapp_action: "whatsapp_link_opened" },
    });
    expect(message.template_vars).not.toHaveProperty("portal_token");
    expect(message.template_vars).not.toHaveProperty("update");
    expect(message).not.toHaveProperty("provider_message_id");
  });
  it("returns history write failures to the caller", async () => {
    insert.mockResolvedValue({ error: { message: "Database unavailable" } });
    const { context } = caller();
    expect((await invoke({ data, context })).ok).toBe(false);
  });
});

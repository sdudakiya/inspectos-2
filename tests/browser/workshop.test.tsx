import { commands, userEvent } from "vitest/browser";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react/pure";
afterEach(cleanup);
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { BillingPanel } from "@/components/operations/BillingPanel";
import { InspectionPanel } from "@/components/ro/InspectionPanel";
import type { workshop } from "./workshop";
import type { Status } from "@/lib/shop-data";
import { pendingInspections, syncInspections } from "@/lib/offline-inspections";
declare module "vitest/browser" {
  interface BrowserCommands {
    workshop: (action: string, args: Record<string, string>) => ReturnType<typeof workshop>;
  }
}
const api = vi.hoisted(() => ({
  transitionOrder: vi.fn(),
  recordWhatsAppOpening: vi.fn(),
  sendInspection: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  navigate: vi.fn(),
  auth: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: api.auth }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: api.rpc, from: api.from, auth: { getUser: api.getUser } },
}));
vi.mock("@/api/shop.functions", () => api);
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => api.navigate }));
async function open(flow: string) {
  const fixture = await commands.workshop("setup", { flow });
  const { order, statuses, id, user, dvi, items, invoices, templates } = fixture;
  const shop = order.shop_id;
  api.getUser.mockResolvedValue({ data: { user: { id: user } } });
  api.auth.mockReturnValue({
    me: { userId: user, shop: { id: shop, currency_code: "USD", locale: "en-US" } },
    can: () => true,
  });
  const qc = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(["statuses"], statuses);
  qc.setQueryData(["dvi-templates"], templates);
  qc.setQueryData(["operations", "invoices", shop, id], invoices);
  qc.setQueryData(["operations", "payment_records", shop, id], []);
  qc.setQueryData(["operations", "payment_attempts", shop, id], []);
  qc.setQueryData(["service-totals", id, "USD"], { entryCurrency: "USD" });
  const key = ["dvi", id, "latest"];
  qc.setQueryData(key, dvi ? { dvi, items, template: null } : null);
  const run = (action: string, values: Record<string, string> = {}) =>
    commands.workshop(action, { user, id, ...values });
  api.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      range: () => query,
      then: async (resolve: (data: unknown) => void) => {
        const state = await run("read");
        resolve({ data: table === "invoices" ? state.invoices : [], error: null });
      },
    };
    return query;
  });
  api.transitionOrder.mockImplementation(async ({ data }) => {
    await run("move", { id: data.orderId, status: data.statusId, version: data.expectedVersion });
    return { ok: true };
  });
  let loseFirstFindingResponse = flow === "offline-advisor";
  api.rpc.mockImplementation(async (name, args) => {
    if (name === "current_shop_id") return { data: shop, error: null };
    if (name === "operations_action_idempotent" && args.p_action === "invoice_void") {
      await run("void", { id: args.p_order, invoice: args.p_data.invoiceId });
    } else if (name === "create_dvi_finding") {
      const result = await run("add", {
        dvi: args.p_dvi,
        title: args.p_title,
        request: args.p_request_id,
      });
      if (loseFirstFindingResponse) {
        loseFirstFindingResponse = false;
        throw new Error("Connection lost after the database saved the finding");
      }
      qc.setQueryData(key, { dvi: result.dvi, items: result.items, template: null });
    } else if (name === "dvi_start") {
      const result = await run("start", { template: args.p_template ?? "" });
      qc.setQueryData(key, {
        dvi: result.dvi,
        items: result.items,
        template: templates[0] ?? null,
      });
    } else throw Error(name);
    return { error: null };
  });
  api.sendInspection.mockImplementation(async ({ data }) => {
    const result = await run("publish", { dvi: data.dviId });
    qc.setQueryData(key, { dvi: result.dvi, items: result.items, template: null });
    return { ok: true, data: { portalUrl: "https://example.invalid/portal/fixture" } };
  });
  const close = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      {flow === "invoice" ? (
        <BillingPanel order={order} />
      ) : dvi || flow === "start" || flow === "archive-empty" ? (
        <InspectionPanel order={order} onPendingChange={() => {}} />
      ) : (
        <TransitionDialog order={order} onClose={close} />
      )}
    </QueryClientProvider>,
  );
  return { read: () => run("read"), close, statuses: statuses as Status[], qc, user, shop };
}
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
it.each([
  ["04", "bay", "Checked In / Intake"],
  ["22", "entry", "Digital Inspection (DVI)"],
] as const)("%s move to %s persists without a stale bay", async (_, flow, label) => {
  const { read, statuses, close } = await open(flow);
  await click(label);
  await click("Move to " + label);
  await waitFor(() => expect(close).toHaveBeenCalled());
  const { order } = await read();
  expect(order.current_status_id).toBe(statuses.find((s) => s.label === label)!.id);
  expect(order.bay_id).toBeNull();
});
it.each(["pointer", "keyboard"])("25 void an unpaid archived invoice via %s", async (mode) => {
  const { read } = await open("invoice");
  const button = screen.getByRole("button", { name: "Void invoice" });
  expect(button).toBeEnabled();
  if (mode === "pointer") await click("Void invoice");
  else {
    button.focus();
    await userEvent.keyboard("{Enter}");
  }
  await screen.findByText("void", {}, { timeout: 5000 });
  expect((await read()).invoices[0].state).toBe("void");
});
it("23 publish an all-green revision and retire the previous task", async () => {
  const { read } = await open("revision");
  expect((await read()).tasks[0].state).not.toBe("superseded");
  await click("Publish estimate & create link");
  await vi.waitFor(async () => expect((await read()).tasks[0].state).toBe("superseded"));
});
it("10 allow the 200th recommendation and block the 201st", async () => {
  const { read } = await open("limit");
  const title = screen.getByLabelText("Additional finding title");
  await userEvent.fill(title, "Last repair");
  await click("Add finding");
  await screen.findByText(/200\/200 recommendations/, {}, { timeout: 5000 });
  await userEvent.fill(title, "Overflow");
  expect(screen.getByRole("button", { name: "Add finding" })).toBeDisabled();
  expect((await read()).items).toHaveLength(200);
}, 45000);
it("starting an inspection moves a checked-in order to Digital Inspection", async () => {
  const { read, statuses } = await open("start");
  expect((await read()).order.current_status_id).toBe(
    statuses.find((s) => s.status_code === "CHECKED_IN")!.id,
  );
  await click("Start inspection");
  await screen.findByText(/0\/200 recommendations/, {}, { timeout: 5000 });
  const { order } = await read();
  expect(order.current_status_id).toBe(
    statuses.find((s) => s.status_code === "DVI_INSPECTION")!.id,
  );
  expect(order.dvi_status).toBe("in_progress");
});

it("archived orders without inspections do not offer a start action", async () => {
  const { read } = await open("archive-empty");
  expect(await screen.findByText(/No inspection was started/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Start inspection" })).toBeNull();
  expect((await read()).dvi).toBeUndefined();
});
it("archived drafts retain findings without edit or submission actions", async () => {
  const { read } = await open("archive-draft");
  expect(await screen.findByText(/inspection is read-only/)).toBeVisible();
  expect(screen.getByText("Front pads")).toBeVisible();
  expect(screen.getByDisplayValue("Replace")).toBeDisabled();
  expect(screen.getByLabelText("Photo")).toBeDisabled();
  expect(
    screen.queryByRole("button", {
      name: /Start inspection|Add finding|Submit for advisor|Publish estimate|Create revised/,
    }),
  ).toBeNull();
  expect((await read()).items).toHaveLength(1);
});

it("an advisor recovers a lost finding response through the inspection outbox", async () => {
  const { read, user, shop } = await open("offline-advisor");
  const title = "Offline brake finding";
  await userEvent.fill(screen.getByLabelText("Additional finding title"), title);
  await click("Add finding");
  await vi.waitFor(async () => {
    expect(await pendingInspections(user, shop)).toMatchObject([{ title }]);
  });

  const original = (await read()).items.find((item: { title: string }) => item.title === title);
  expect(original).toBeDefined();
  expect(await syncInspections(user, shop)).toBe(1);
  expect(await pendingInspections(user, shop)).toEqual([]);
  expect((await read()).items).toEqual([original]);
});

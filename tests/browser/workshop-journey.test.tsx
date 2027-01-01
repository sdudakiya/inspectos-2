import { cleanup, fireEvent, render, screen, within } from "@testing-library/react/pure";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { Route as ScheduleRoute } from "@/routes/_authenticated/schedule";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { InspectionPanel } from "@/components/ro/InspectionPanel";
import { CustomerServicePage } from "@/components/portal/CustomerServicePage";
import { BillingPanel } from "@/components/operations/BillingPanel";
import { PartsPanel } from "@/components/operations/PartsPanel";
import { RepairWorkPanel } from "@/components/operations/RepairWorkPanel";
import { orderQuery, type BoardOrder } from "@/lib/shop-data";
import { localInput } from "@/lib/operations";
import { portalPayloadSchema } from "@/lib/portal";
import { can } from "@/lib/permissions";
import type { ReactNode } from "react";

const api = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  useAuth: vi.fn(),
  navigate: vi.fn(),
  transitionOrder: vi.fn(),
  sendInspection: vi.fn(),
  recordWhatsAppOpening: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: api.rpc,
    from: api.from,
    auth: { getUser: async () => ({ data: { user: { id: api.useAuth().me.userId } } }) },
  },
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: api.useAuth }));
vi.mock("@/api/shop.functions", () => api);
vi.mock("@tanstack/react-router", async (load) => ({
  ...(await load<typeof import("@tanstack/react-router")>()),
  useNavigate: () => api.navigate,
}));
afterEach(cleanup);

type Row = Record<string, string | number | null | boolean>;
type Result = { data: unknown; error: { message: string } | null };

function query(read: () => Promise<Result>, table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const sorts: { key: string; ascending: boolean }[] = [];
  let start = 0;
  let end: number | undefined;
  let single = false;
  const builder = {
    select: () => builder,
    eq: (key: string, value: unknown) => {
      if (key !== "invoices.repair_order_id") filters.push((row) => row[key] === value);
      return builder;
    },
    match: (fields: Row) => {
      for (const [key, value] of Object.entries(fields)) builder.eq(key, value);
      return builder;
    },
    not: (key: string, op: string, value: unknown) => {
      if (op !== "is") throw Error("Unsupported filter " + op);
      filters.push((row) => row[key] !== value);
      return builder;
    },
    gte: (key: string, value: string) => {
      filters.push((row) => Date.parse(String(row[key])) >= Date.parse(value));
      return builder;
    },
    lt: (key: string, value: string) => {
      filters.push((row) => Date.parse(String(row[key])) < Date.parse(value));
      return builder;
    },
    or: () => builder, // The isolated shop begins with no customers to match.
    order: (key: string, options?: { ascending?: boolean }) => {
      sorts.push({ key, ascending: options?.ascending !== false });
      return builder;
    },
    limit: (count: number) => {
      end = count;
      return builder;
    },
    range: (first: number, last: number) => {
      start = first;
      end = last + 1;
      return builder;
    },
    maybeSingle: () => {
      single = true;
      return builder;
    },
    single: () => builder.maybeSingle(),
    then: (resolve: (value: Result) => unknown, reject: (error: unknown) => unknown) =>
      read().then((result) => {
        if (result.error) return resolve(result);
        const rows = (result.data as Row[]).filter((row) => filters.every((filter) => filter(row)));
        rows.sort((a, b) => {
          for (const { key, ascending } of sorts) {
            const compare = String(a[key]).localeCompare(String(b[key]), undefined, {
              numeric: true,
            });
            if (compare) return ascending ? compare : -compare;
          }
          return 0;
        });
        const values = rows
          .slice(start, end)
          .map((row) => (table === "dvi_items" ? { ...row, dvi_media: [] } : row));
        return resolve({ data: single ? (values[0] ?? null) : values, error: null });
      }, reject),
  };
  return builder;
}

const button = (name: string | RegExp) => screen.findByRole("button", { name });
const click = async (name: string | RegExp) => {
  const target = await button(name);
  await vi.waitFor(() => expect(target).toBeEnabled());
  await userEvent.click(target);
};
const fill = async (label: string | RegExp, value: string) =>
  userEvent.fill(await screen.findByLabelText(label), value);

it("books, checks in, approves, repairs, invoices and hands over the same vehicle", async () => {
  const { user, shop, technician } = await commands.workshop("journeySetup", {});
  let actor = user;
  let token: string;
  let publishError: unknown;
  let lastError: unknown;
  const rpc = async (name: string, args: object = {}): Promise<Result> => {
    const result = await commands.workshop("journeyRpc", {
      user: actor,
      name,
      payload: JSON.stringify(args),
    });
    if (result.error) lastError = { name, ...result.error };
    return result;
  };
  const read = async (table: string, reader = user): Promise<Row[]> => {
    const result: Result = await commands.workshop("journeyRead", { user: reader, table });
    if (result.error) throw Error(result.error.message);
    return result.data as Row[];
  };
  api.rpc.mockImplementation(rpc);
  api.from.mockImplementation((table) =>
    query(async () => ({ data: await read(table, actor), error: null }), table),
  );
  api.useAuth.mockImplementation(() => ({
    session: null,
    me: {
      userId: actor,
      shop: {
        id: shop,
        name: "Journey Workshop",
        currency_code: "USD",
        country_code: "US",
        locale: "en-US",
      },
    },
    can: (permission: Parameters<typeof can>[1]) =>
      can(actor === user ? "owner" : "technician", permission),
  }));
  api.transitionOrder.mockImplementation(async ({ data }) => {
    const result = await rpc("transition_order", {
      p_order: data.orderId,
      p_status: data.statusId,
      p_expected_version: data.expectedVersion,
      p_parts_vendor: data.partsVendorId,
      p_technician: data.technicianId,
      p_bay: data.bayId,
      p_qc_signoff: data.qcSignoff,
    });
    return result.error ? { ok: false, error: result.error } : { ok: true };
  });
  api.sendInspection.mockImplementation(async ({ data }) => {
    const result = await rpc("dvi_send", { p_dvi: data.dviId });
    if (result.error) {
      publishError = result.error;
      return { ok: false, error: result.error };
    }
    token = (result.data as { token: string }).token;
    return { ok: true, data: { portalUrl: location.origin + "/portal/" + token } };
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const show = (node: ReactNode) => {
    cleanup();
    render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
  };
  const Schedule = ScheduleRoute.options.component!;
  show(<Schedule />);
  const tomorrow = new Date(Date.now() + 86400000);
  const day = localInput(tomorrow).slice(0, 10);
  fireEvent.change(screen.getByLabelText("Appointment date"), { target: { value: day } });
  await click("Book Appointment");
  await fill("Customer / Vehicle Name", "Ana Lee");
  await fill("Contact Phone", "+14155552671");
  await click("Confirm Booking");
  await click(/^arrived$/i);
  await click("Check in");
  const intake = within(await screen.findByRole("dialog"));
  for (const [label, value] of Object.entries({
    "First name": "Ana",
    "Last name": "Lee",
    Year: "2021",
    Make: "Toyota",
    Model: "Camry",
  }))
    fireEvent.change(intake.getByLabelText(label), { target: { value } });
  const submitIntake = intake.getByRole("button", { name: "Check in", exact: true });
  expect(submitIntake).toBeEnabled();
  fireEvent.click(submitIntake);
  await vi.waitFor(() => expect(api.navigate).toHaveBeenCalled(), { timeout: 3000 });
  const id = api.navigate.mock.lastCall![0].params.orderId as string;
  expect(await read("appointments")).toContainEqual(
    expect.objectContaining({ repair_order_id: id, state: "completed" }),
  );
  function OrderView({ children }: { children: (order: BoardOrder) => ReactNode }) {
    const order = useQuery(orderQuery(id));
    return order.data ? children(order.data) : null;
  }
  const withOrder = (body: (order: BoardOrder) => ReactNode) => show(<OrderView>{body}</OrderView>);
  const inspection = (order: BoardOrder) => (
    <InspectionPanel order={order} onPendingChange={() => {}} />
  );
  withOrder(inspection);
  await click("Start inspection");
  await fill("Additional finding title", "Front brake pads");
  await click("Add finding");
  await fill("Front brake pads · Estimated price", "100");
  await click("Save changes");
  await vi.waitFor(async () =>
    expect(Number((await read("dvi_items"))[0]?.estimated_cost), JSON.stringify(lastError)).toBe(
      100,
    ),
  );
  await click("Submit inspection");
  await click("Confirm estimate review");
  await click("Publish estimate & create link");
  await vi.waitFor(() => expect(token, JSON.stringify(publishError)).toBeTruthy());
  const payload = await rpc("portal_get", { p_token: token! });
  const portal = { ...portalPayloadSchema.parse(payload.data), documents: [] };
  show(
    <CustomerServicePage
      data={portal}
      refreshing={false}
      refreshError={false}
      onRefresh={() => {}}
      onAuthorize={async (input) => {
        const result = await rpc("authorize_estimate", {
          p_token: token!,
          p_dvi: input.inspectionId,
          p_decisions: input.decisions,
          p_signature: input.signatureDataUrl,
          p_consent: input.consentText,
          p_ip: "",
          p_ua: "",
        });
        return { ok: !result.error, message: result.error?.message };
      }}
    />,
  );
  await click("Approve Front brake pads");
  await fill(/Type your full name/, "Ana Lee");
  await userEvent.click(screen.getByRole("checkbox"));
  await click("Confirm & Authorize Selected Work");
  await vi.waitFor(async () =>
    expect((await read("dvi_inspections"))[0]?.customer_authorized_at).toBeTruthy(),
  );
  await qc.invalidateQueries();
  withOrder(inspection);
  await click("Acknowledge customer decisions");

  const move = async (stage: string, choose?: () => Promise<void>) => {
    const close = vi.fn();
    withOrder((order) => <TransitionDialog order={order} onClose={close} />);
    await click(new RegExp("^" + stage));
    await choose?.();
    await click(new RegExp("^Move to " + stage));
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
  };
  const choose = async (label: string | RegExp, option: string) => {
    await userEvent.click(await screen.findByRole("combobox", { name: label }));
    await userEvent.click(await screen.findByRole("option", { name: option }));
  };
  await move("Waiting on Parts", async () => {
    await userEvent.click(await screen.findByText("Choose vendor"));
    await userEvent.click(await screen.findByRole("option", { name: "NAPA Auto Parts" }));
  });
  withOrder((order) => <PartsPanel order={order} />);
  await fill("Part description", "Front brake pads");
  await fill("Part number / SKU", "PAD-1");
  await click(/Request part/i);
  const supplier = await screen.findByLabelText("Supplier");
  const napa = (await within(supplier).findByRole("option", {
    name: "NAPA Auto Parts",
  })) as HTMLOptionElement;
  fireEvent.change(supplier, { target: { value: napa.value } });
  await click("Place order");
  await click("Receive parts");
  await move("In Progress", async () => {
    await choose("Technician", "Jamie Mechanic");
    await choose("Bay", "Bay 1");
  });

  actor = technician;
  withOrder((order) => <RepairWorkPanel order={order} />);
  await click("Start / resume");
  await click("Start labor clock");
  await button("Stop labor clock");
  await click("Complete repair");
  await vi.waitFor(async () => expect((await read("labor_entries"))[0]?.stopped_at).toBeTruthy());

  actor = user;
  await move("Quality Control");
  withOrder((order) => <RepairWorkPanel order={order} />);
  await userEvent.click(await screen.findByLabelText("Approved repairs verified"));
  await userEvent.click(await screen.findByLabelText(/Road test/));
  await fill(/QC findings/, "Braking verified on road test");
  await click("Record QC outcome");
  await vi.waitFor(async () => expect((await read("repair_orders"))[0]?.qc_status).toBe("passed"));
  await move("Vehicle Ready");

  withOrder((order) => <BillingPanel order={order} />);
  await fill("Description", "Front brake pads");
  await fill("Unit amount", "100");
  await click("Add line");
  await fill(/Invoice \/ difference explanation/, "Final parts and labor total");
  await click("Issue invoice");
  await fill("Amount", "100");
  await fill(/reference/i, "Journey receipt");
  await click("Record payment");
  await vi.waitFor(async () => {
    const invoices = await read("invoices");
    expect(invoices).toEqual([
      expect.objectContaining({ repair_order_id: id, total_cents: 10000 }),
    ]);
    expect(await read("payment_records")).toEqual([
      expect.objectContaining({
        invoice_id: invoices[0]!.id,
        amount_cents: 10000,
        reference: "Journey receipt",
      }),
    ]);
  });

  show(<Schedule />);
  fireEvent.change(screen.getByLabelText("Appointment date"), { target: { value: day } });
  await click("Book Appointment");
  await fill("Customer / Vehicle Name", "Ana Lee pickup");
  await fill("Contact Phone", "+14155552671");
  fireEvent.change(screen.getByLabelText("Visit Type"), { target: { value: "collection" } });
  await vi.waitFor(() =>
    expect(
      within(screen.getByLabelText("Linked Repair Order")).getByRole("option", { name: /Ana Lee/ }),
    ).toBeVisible(),
  );
  fireEvent.change(screen.getByLabelText("Linked Repair Order"), { target: { value: id } });
  fireEvent.change(screen.getByLabelText("Pickup slot starts"), {
    target: { value: day + "T16:00" },
  });
  fireEvent.change(screen.getByLabelText("Pickup slot ends"), {
    target: { value: day + "T17:00" },
  });
  await click("Confirm Booking");
  await click(/^arrived$/i);
  await click("Confirm key handover");
  await vi.waitFor(async () => {
    const pickup = (await read("appointments")).find((row) => row.kind === "collection");
    expect(pickup).toMatchObject({ repair_order_id: id, state: "completed", collected_by: user });
    expect(pickup?.collected_at).toBeTruthy();
  });
  expect(await read("repair_orders")).toHaveLength(1);
  const delivered = await rpc("portal_get", { p_token: token! });
  show(
    <CustomerServicePage
      data={{ ...portalPayloadSchema.parse(delivered.data), documents: [] }}
      refreshing={false}
      refreshError={false}
      onRefresh={() => {}}
      onAuthorize={async () => {
        throw Error("Delivered orders cannot be authorized again");
      }}
    />,
  );
  await vi.waitFor(() => expect(screen.getByText(/Your handover is complete/)).toBeVisible());
}, 90000);

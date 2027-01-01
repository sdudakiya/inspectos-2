import { PartsPanel } from "@/components/operations/PartsPanel";
import { Route as boardRoute } from "@/routes/_authenticated/board";
import { Route as portalRoute } from "@/routes/portal.$token";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { appointmentCheckIn } from "@/lib/checkin-validation";
import { RepairWorkPanel } from "@/components/operations/RepairWorkPanel";
vi.mock("@/components/ui/ThemeSwitcher", () => ({ ThemeSwitcher: () => null }));
vi.mock("@/api/portal.functions", () => ({ authorizePortal: vi.fn(), getPortal: vi.fn() }));
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react/pure";
import { it, vi, expect, afterEach, beforeEach } from "vitest";
import type { ComponentType, ReactNode } from "react";
import { activeBayOrders, type Status, type BoardOrder } from "@/lib/shop-data";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { Route } from "@/routes/_authenticated/schedule";
import { CustomerServicePage } from "@/components/portal/CustomerServicePage";
import {
  CustomerConversation,
  CustomerBillingAndCollection,
} from "@/components/portal/CustomerConversation";
import { DocumentsPanel } from "@/components/ro/DocumentsPanel";
import { invoiceStatus } from "@/lib/invoice-status";
import { BillingPanel } from "@/components/operations/BillingPanel";
import { ActionButton } from "@/components/operations/ActionForm";
import { InspectionPanel } from "@/components/ro/InspectionPanel";
import { InspectionItem } from "@/components/ro/InspectionItem";
import { serviceRecord } from "@/test/fixtures/service-record";

const mock = vi.hoisted(() => ({
  assign: true,
  infinite: vi.fn(),
  cancelQueries: vi.fn(),
  setQueryData: vi.fn(),
  transition: vi.fn(),
  checkin: vi.fn(),
  rpc: vi.fn(),
  upload: vi.fn(),
  customer: vi.fn(),
  invalidateQueries: vi.fn(),
  queue: vi.fn(),
  query: vi.fn(),
  navigate: vi.fn(),
  sync: vi.fn(),
  pending: vi.fn(),
  toastMessage: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { message: mock.toastMessage, error: vi.fn(), success: vi.fn() },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mock.rpc } }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    me: {
      userId: "user",
      shop: { id: "shop", country_code: "US", currency_code: "USD", locale: "en-US" },
    },
    can: (permission: string) => permission !== "ro.assign_bay" || mock.assign,
  }),
}));
vi.mock("@/lib/offline-inspections", () => ({
  queueInspection: mock.queue,
  pendingInspections: mock.pending,
  syncInspections: mock.sync,
}));
vi.mock("@/api/shop.functions", () => ({
  transitionOrder: mock.transition,
  quickAddOrder: mock.checkin,
  sendInspection: vi.fn(),
  recordWhatsAppOpening: vi.fn(),
}));
vi.mock("@/api/customer-workflows.functions", () => ({ customerOperation: mock.customer }));
vi.mock("@/api/documents.functions", () => ({ uploadServiceDocument: mock.upload }));
vi.mock("@tanstack/react-query", () => ({
  queryOptions: (options: unknown) => options,
  useInfiniteQuery: mock.infinite,
  useQuery: mock.query,
  useMutation: vi.fn(),
  useQueryClient: () => mock,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useLoaderData: () => null,
    useParams: () => ({ token: "a".repeat(43) }),
  }),
  useNavigate: () => mock.navigate,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
const Schedule = Route.options.component as ComponentType;
const order = { id: "ro", shop_id: "shop" } as BoardOrder;
const input = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
async function press(element: HTMLElement) {
  if (import.meta.env.MODE === "browser") {
    const { userEvent } = await import("vitest/browser");
    await act(async () => {
      await userEvent.click(element);
    });
  } else fireEvent.click(element);
}
const click = (name: string) => press(screen.getByRole("button", { name }));
const empty = { data: [], refetch: vi.fn() };
const appointment = {
  id: "a",
  kind: "service",
  state: "booked",
  title: "Sam Lee",
  phone: "+14155552671",
  starts_at: new Date().toISOString(),
  ends_at: new Date(Date.now() + 1800000).toISOString(),
};
function deferred<T>() {
  let resolve!: (data: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
afterEach(cleanup);
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  mock.assign = true;
  vi.clearAllMocks();
  mock.query.mockReturnValue(empty);
  mock.rpc.mockReset().mockResolvedValue({ error: null });
  mock.queue.mockResolvedValue("persistent");
  mock.pending.mockResolvedValue([]);
  mock.sync.mockResolvedValue(1);
});
it("warns when a queued billing action has best-effort browser storage", async () => {
  mock.queue.mockResolvedValueOnce("best-effort");
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    render(
      <ActionButton action="invoice" orderId="ro" data={{ number: "INV-1" }}>
        Issue invoice
      </ActionButton>,
    );
    await click("Issue invoice");
    await waitFor(() => expect(mock.toastMessage).toHaveBeenCalledOnce());
    expect(mock.toastMessage).toHaveBeenCalledWith("Invoice queued for sync", {
      description:
        "Browser storage is best effort. Reconnect and sync soon to avoid losing this action.",
    });
  } finally {
    online.mockRestore();
  }
});
it("creates a fresh request after a confirmed identical billing action", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  try {
    render(
      <ActionButton action="payment" orderId="ro" data={{ invoiceId: "inv", amountCents: 500 }}>
        Record payment
      </ActionButton>,
    );
    await click("Record payment");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Record payment" })).toBeEnabled(),
    );
    await click("Record payment");
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    const requestIds = mock.rpc.mock.calls.map(
      ([, args]) => (args as { p_request_id: string }).p_request_id,
    );
    expect(requestIds[0]).toEqual(expect.any(String));
    expect(requestIds[1]).toEqual(expect.any(String));
    expect(requestIds[0]).not.toBe(requestIds[1]);
  } finally {
    online.mockRestore();
  }
});
it("reuses the request after an unconfirmed billing action", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  mock.rpc
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ error: null });
  try {
    render(
      <ActionButton action="payment" orderId="ro" data={{ invoiceId: "inv", amountCents: 500 }}>
        Record payment
      </ActionButton>,
    );
    await click("Record payment");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Record payment" })).toBeEnabled(),
    );
    await click("Record payment");
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    expect(mock.rpc.mock.calls[0]).toEqual(mock.rpc.mock.calls[1]);
  } finally {
    online.mockRestore();
  }
});
it("keeps repeated identical offline payments as separate queued transactions", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    render(
      <ActionButton action="payment" orderId="ro" data={{ invoiceId: "inv", amountCents: 500 }}>
        Record payment
      </ActionButton>,
    );
    await click("Record payment");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Record payment" })).toBeEnabled(),
    );
    await click("Record payment");
    expect(mock.queue).toHaveBeenCalledTimes(2);
    const requestIds = mock.queue.mock.calls.map(
      ([job]) => (job as { requestId: string }).requestId,
    );
    expect(requestIds[0]).not.toBe(requestIds[1]);
  } finally {
    online.mockRestore();
  }
});
it("clearing the promised pickup preserves the booking render", async () => {
  const { container } = render(<Schedule />);
  await click("Book Appointment");
  expect(() =>
    input(container.querySelectorAll('input[type="datetime-local"]')[1]!, ""),
  ).not.toThrow();
  expect(screen.getByRole("button", { name: "Confirm Booking" })).toBeDisabled();
});
it("clearing the arrival preserves the rescheduling render", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "appointments" ? { data: [appointment] } : empty,
  );
  const { container } = render(<Schedule />);
  await click("Reschedule");
  expect(() => input(container.querySelector('input[type="datetime-local"]')!, "")).not.toThrow();
  expect(screen.getByRole("button", { name: "Save Rescheduled Time" })).toBeDisabled();
});
it("booking a second visit clears the first visit's note", async () => {
  render(<Schedule />);
  await click("Tomorrow");
  await click("Book Appointment");
  input(screen.getByLabelText("Customer / Vehicle Name"), "Sam Lee");
  input(screen.getByLabelText("Contact Phone"), "+14155552671");
  input(screen.getByLabelText("Visit Note"), "Sam only");
  await click("Confirm Booking");
  await screen.findByRole("button", { name: "Book Appointment" });
  await click("Book Appointment");
  expect(screen.getByLabelText("Visit Note")).toHaveValue("");
});
it("queues an offline appointment with a stable request ID and provisional status", async () => {
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  mock.queue.mockImplementationOnce(async (job) => {
    mock.pending.mockResolvedValue([job]);
    return "persistent";
  });
  try {
    render(<Schedule />);
    await click("Tomorrow");
    await click("Book Appointment");
    input(screen.getByLabelText("Customer / Vehicle Name"), "Sam Lee");
    input(screen.getByLabelText("Contact Phone"), "+14155552671");
    await click("Confirm Booking");

    await waitFor(() => expect(mock.queue).toHaveBeenCalledOnce());
    expect(mock.queue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "appointment",
        requestId: expect.any(String),
        orderId: undefined,
        args: expect.objectContaining({
          title: "Sam Lee",
          phone: "+14155552671",
          kind: "service",
        }),
      }),
    );
    expect(mock.sync).not.toHaveBeenCalled();
  } finally {
    connection.mockRestore();
  }
});
it("a schedule rerender preserves the open appointment check-in draft", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "appointments"
      ? { data: [{ ...appointment, state: "arrived" }] }
      : k[0] === "customer-auto-match" || k[1] === "active-vehicle-order"
        ? { data: null }
        : empty,
  );
  const { rerender } = render(<Schedule />);
  await click("Check in");
  input(document.getElementById("qa-make")!, "Honda");
  expect(document.getElementById("qa-make")).toHaveValue("Honda");
  rerender(<Schedule />);
  expect(document.getElementById("qa-make")).toHaveValue("Honda");
});
it("an invalid replacement discards the previously selected PDF", async () => {
  mock.upload.mockResolvedValue({ ok: true });
  render(<DocumentsPanel order={order} />);
  const el = screen.getByLabelText("Document file");
  const content = "%PDF-1.4\n%%EOF";
  for (const file of [
    new File([content], "A.pdf", { type: "application/pdf" }),
    new File([new Uint8Array(10485761)], "B.pdf", { type: "application/pdf" }),
  ])
    fireEvent.change(el, { target: { files: [file] } });
  expect(screen.getByRole("button", { name: "Share document" })).toBeDisabled();
  expect(mock.upload).not.toHaveBeenCalled();
});
it("an unpaid balance and enabled void stay hidden while the payment query is still loading", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "invoices"
      ? {
          data: [
            {
              id: "i",
              lines: [],
              state: "issued",
              currency: "USD",
              total_cents: 10000,
              subtotal_cents: 10000,
              tax_cents: 0,
            },
          ],
        }
      : { isPending: true },
  );
  render(<BillingPanel order={order} />);
  expect(screen.getByText(/Subtotal/)).toBeInTheDocument();
  expect(screen.queryByText(/Balance/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Void invoice" })).toBeNull();
});
it("an inspection query error offers recovery instead of starting", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "dvi"
      ? { isError: true, error: new Error("Offline") }
      : {
          ...empty,
          data: k[0] === "dvi-templates" ? [{ id: "t", title: "Test", is_default: true }] : [],
        },
  );
  render(<InspectionPanel order={order} onPendingChange={vi.fn()} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
  expect(screen.queryByRole("button", { name: "Start inspection" })).toBeNull();
});
it("an estimate-version query error can be retried without hiding the inspection", () => {
  const refetch = vi.fn();
  const data = {
    dvi: { id: "d", version: 1, sent_at: null, customer_authorized_at: null },
    items: [],
    template: null,
  };
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "dvi" ? { data } : k[0] === "dvi-versions" ? { isError: true, refetch } : empty,
  );
  render(<InspectionPanel order={order} onPendingChange={vi.fn()} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load estimate versions");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(refetch).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Submit inspection" })).toBeInTheDocument();
});
const item = {
  id: "i",
  dvi_id: "d",
  category: "Brakes",
  title: "Pads",
  condition: "red",
  estimated_cost: 50,
  technician_notes: "Old",
  updated_at: "2026-01-01T00:00:00Z",
  dvi_media: [],
  customer_approved: null,
  created_at: "2026-01-01T00:00:00Z",
  shop_id: "shop",
};
const props = {
  item,
  category: item.category,
  title: item.title,
  dviId: "d",
  shopId: "shop",
  onSaved: vi.fn(),
  onPendingChange: vi.fn(),
  locked: false,
};
it("load saved version uses the latest timestamp on the next edit", async () => {
  mock.rpc.mockResolvedValue({ error: { message: "STALE_VERSION" } });
  const { rerender } = render(<InspectionItem {...props} />);
  input(screen.getByPlaceholderText("Notes for the customer"), "Mine");
  rerender(
    <InspectionItem
      {...props}
      item={{ ...item, updated_at: "2026-01-02T00:00:00Z", technician_notes: "Theirs" }}
    />,
  );
  await click("Save changes");
  await screen.findByText("Keep my edits after review");
  await click("Load saved version");
  expect(screen.getByPlaceholderText("Notes for the customer")).toHaveValue("Theirs");
  input(screen.getByPlaceholderText("Notes for the customer"), "After reload");
  await click("Save changes");
  expect(mock.rpc).toHaveBeenLastCalledWith(
    "save_dvi_item",
    expect.objectContaining({
      p_notes: "After reload",
      p_expected_updated_at: "2026-01-02T00:00:00Z",
    }),
  );
});
it("a failed condition change is preserved on retry", async () => {
  mock.rpc.mockResolvedValue({ error: { message: "Offline" } });
  render(<InspectionItem {...props} />);
  input(screen.getByPlaceholderText("Notes for the customer"), "New");
  await click("Soon");
  await screen.findByText("Retry save");
  await click("Retry save");
  expect(mock.rpc.mock.calls.map((call) => call[1].p_condition)).toEqual(["yellow", "yellow"]);
});
it("chat locks the composer in flight", async () => {
  const sent = deferred<{ ok: boolean }>();
  mock.customer.mockReturnValue(sent.promise);
  render(<CustomerConversation token="test" complete={true} />);
  input(screen.getByRole("textbox"), "A");
  await click("Send Note");
  expect(screen.getByRole("textbox")).toBeDisabled();
  expect(screen.getByRole("button", { name: "1 star" })).toBeDisabled();
  await act(async () => {
    sent.resolve({ ok: true });
  });
  expect(screen.getByRole("textbox")).toHaveValue("");
});
it("the customer cannot reverse a decision while the opposite decision is being submitted", async () => {
  const sent = deferred<{ ok: boolean }>();
  const onAuthorize = vi.fn(() => sent.promise);
  render(
    <CustomerServicePage
      data={serviceRecord}
      refreshing={false}
      refreshError={false}
      onRefresh={vi.fn()}
      onAuthorize={onAuthorize}
    />,
  );
  input(screen.getByLabelText("Type your full name to sign electronically"), "Asha Kumar");
  await press(screen.getByRole("checkbox"));
  await click("Approve Front brakes");
  await click("Decline Rear tire");
  await click("Confirm & Authorize Selected Work");
  expect(screen.getByRole("button", { name: "Decline Front brakes" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Decline Front brakes" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect(onAuthorize).toHaveBeenCalledWith(
    expect.objectContaining({
      decisions: expect.arrayContaining([{ itemId: serviceRecord.items[0]!.id, approved: true }]),
    }),
  );
  await act(async () => {
    sent.resolve({ ok: true });
  });
});

it("switching from ready to appointment clears hidden signoff", async () => {
  const statuses = [
    { id: "appt", label: "Appointment Booked", step_order: 1, status_code: "APPT" },
    { id: "intake", label: "Intake", step_order: 2, status_code: "CHECKED_IN" },
    {
      id: "ready",
      label: "Vehicle Ready",
      step_order: 7,
      status_code: "COMPLETED_READY",
      is_terminal: true,
      requires_qc_signoff: true,
    },
  ];
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "statuses" ? { data: statuses } : empty,
  );
  mock.transition.mockResolvedValue({ ok: true });
  render(
    <TransitionDialog
      order={{ ...order, current_status_id: "intake", qc_status: "pending" }}
      onClose={vi.fn()}
    />,
  );
  await press(screen.getByRole("checkbox"));
  await click("Appointment Booked");
  expect(screen.queryByRole("checkbox")).toBeNull();
  await click("Move to Appointment Booked");
  expect(mock.transition).toHaveBeenCalledWith({
    data: expect.objectContaining({ statusId: "appt", qcSignoff: undefined }),
  });
});

it("prevents selecting a skipped forward status while keeping backward rework available", async () => {
  const statuses = [
    { id: "appt", label: "Appointment Booked", step_order: 1, status_code: "APPT" },
    { id: "intake", label: "Intake", step_order: 2, status_code: "CHECKED_IN" },
    { id: "diagnosis", label: "Diagnosis", step_order: 3, status_code: "DIAGNOSIS" },
    { id: "ready", label: "Vehicle Ready", step_order: 4, status_code: "COMPLETED_READY" },
  ];
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "statuses" ? { data: statuses } : empty,
  );
  mock.transition.mockResolvedValue({ ok: true });
  render(<TransitionDialog order={{ ...order, current_status_id: "intake" }} onClose={vi.fn()} />);

  expect(screen.getByRole("button", { name: /^Diagnosis$/ })).toBeEnabled();
  expect(screen.getByRole("button", { name: /Vehicle Ready/ })).toBeDisabled();
  await click("Appointment Booked");
  await click("Move to Appointment Booked");
  expect(mock.transition).toHaveBeenCalledWith({
    data: expect.objectContaining({ statusId: "appt" }),
  });
});
it("a completed record is read only", async () => {
  render(
    <CustomerServicePage
      data={{
        ...serviceRecord,
        isComplete: true,
        statusCode: "COMPLETED_READY",
        status: "Vehicle Ready",
      }}
      refreshing={false}
      refreshError={false}
      onRefresh={vi.fn()}
      onAuthorize={vi.fn()}
    />,
  );
  await waitFor(() => expect(screen.getByText(/All work is completed/)).toBeVisible());
  expect(screen.queryByRole("button", { name: "Approve Front brakes" })).toBeNull();
});
it.each([true, undefined])(
  "shows collected status without prompting for pickup again when isCollected is %s",
  async (isCollected) => {
    render(
      <CustomerServicePage
        data={{ ...serviceRecord, isComplete: true, isCollected, status: "Vehicle collected" }}
        refreshing={false}
        refreshError={false}
        onRefresh={vi.fn()}
        onAuthorize={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Vehicle collected" })).toBeVisible(),
    );
    expect(screen.queryByText(/You can schedule collection/)).toBeNull();
    expect(screen.queryByText(/Promised pickup/)).toBeNull();
  },
);

it("can report QC failure before either check is verified", async () => {
  render(<RepairWorkPanel order={{ ...order, qc_status: "pending" }} />);
  const submit = screen.getByRole("button", { name: "Record QC outcome" });
  input(screen.getByLabelText(/QC findings/), "Unable to verify the brake repair.");
  expect(submit).toBeDisabled();
  input(screen.getByLabelText("Outcome"), "false");
  expect(submit).toBeEnabled();
  await press(submit);
  expect(mock.rpc).toHaveBeenCalledWith("operations_action", {
    p_action: "qc",
    p_order: "ro",
    p_data: expect.objectContaining({ passed: false, roadTest: false, repairCheck: false }),
  });
});

it("reuses the invoice request ID after an uncertain online response", async () => {
  mock.rpc
    .mockResolvedValueOnce({ error: { message: "Connection lost after save" } })
    .mockResolvedValueOnce({ error: null });
  render(
    <ActionButton
      action="invoice"
      orderId="ro"
      data={{
        number: "INV-204",
        lines: [{ description: "Brake pads", quantity: 1, unitCents: 24000 }],
        taxCents: 0,
        note: "Approved repair work",
        expectedCurrency: "USD",
      }}
    >
      Issue invoice
    </ActionButton>,
  );

  await click("Issue invoice");
  await screen.findByRole("button", { name: "Issue invoice" });
  await click("Issue invoice");

  expect(mock.rpc).toHaveBeenCalledTimes(2);
  expect(mock.rpc.mock.calls[0]?.[1]).toMatchObject({
    p_action: "invoice",
    p_order: "ro",
    p_data: expect.objectContaining({ number: "INV-204" }),
  });
  expect(mock.rpc.mock.calls[0]?.[1].p_request_id).toBe(mock.rpc.mock.calls[1]?.[1].p_request_id);
});

it("staff estimate excludes a priced Good item which the portal excludes", async () => {
  const data = {
    dvi: { id: "d", version: 1 },
    template: { title: "Test", categories: [] },
    items: [{ ...item, condition: "green" }],
  };
  mock.query.mockImplementation(({ queryKey: k }) => (k[0] === "dvi" ? { data } : { ...empty }));
  render(<InspectionPanel order={order} onPendingChange={vi.fn()} />);
  await act(async () => {});
  expect(screen.getByText(/estimate \$0.00/)).toBeVisible();
});
it("pending check-in cannot be cancelled", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "appointments"
      ? { data: [{ ...appointment, state: "arrived" }] }
      : k[0] === "customer-auto-match" || k[1] === "active-vehicle-order"
        ? { data: null }
        : empty,
  );
  const sent = deferred<number>();
  mock.queue.mockImplementationOnce(async (job) => {
    mock.pending.mockResolvedValue([job]);
    return "persistent";
  });
  mock.sync.mockReturnValue(sent.promise);
  render(<Schedule />);
  await click("Check in");
  for (const [key, value] of Object.entries({ make: "Honda", model: "Civic", year: "2020" }))
    input(document.getElementById("qa-" + key)!, value);
  await click("Check in");
  await waitFor(() => expect(mock.queue).toHaveBeenCalledOnce());
  expect(mock.sync).toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await waitFor(() => expect(screen.getByRole("dialog")).toBeVisible());
  await act(async () => {
    sent.resolve(0);
  });
  expect(mock.navigate).not.toHaveBeenCalled();
});
it("queues an offline order transition with its expected version", async () => {
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "statuses"
      ? {
          data: [
            { id: "intake", step_order: 1, status_code: "CHECKED_IN", label: "Checked in" },
            { id: "diagnosis", step_order: 2, status_code: "DIAGNOSIS", label: "Diagnosis" },
          ],
        }
      : empty,
  );
  try {
    render(
      <TransitionDialog
        order={{ ...order, ro_number: "1001", current_status_id: "intake", row_version: 4 }}
        onClose={vi.fn()}
      />,
    );
    await click("Move to Diagnosis");
    expect(mock.queue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "transition",
        requestId: expect.any(String),
        args: expect.objectContaining({
          p_order: "ro",
          p_status: "diagnosis",
          p_expected_version: 4,
        }),
      }),
    );
    expect(mock.transition).not.toHaveBeenCalled();
    expect(mock.sync).not.toHaveBeenCalled();
  } finally {
    connection.mockRestore();
  }
});
it("queues a transition with the same request ID after an uncertain network failure", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "statuses"
      ? {
          data: [
            { id: "intake", step_order: 1, status_code: "CHECKED_IN", label: "Checked in" },
            { id: "diagnosis", step_order: 2, status_code: "DIAGNOSIS", label: "Diagnosis" },
          ],
        }
      : empty,
  );
  mock.transition.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(
    <TransitionDialog
      order={{ ...order, ro_number: "1001", current_status_id: "intake", row_version: 4 }}
      onClose={vi.fn()}
    />,
  );
  await click("Move to Diagnosis");
  await waitFor(() => expect(mock.queue).toHaveBeenCalledOnce());
  const transitionRequest = mock.transition.mock.calls.at(-1)?.[0].data;
  expect(transitionRequest.requestId).toEqual(expect.any(String));
  expect(mock.queue).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "transition",
      requestId: transitionRequest.requestId,
      args: expect.objectContaining({ p_expected_version: 4 }),
    }),
  );
});
it("a delayed approval response for the previous version cannot mark the new version submitted", async () => {
  const sent = deferred<{ ok: boolean }>();
  const options = {
    data: serviceRecord,
    refreshing: false,
    refreshError: false,
    onRefresh: vi.fn(),
    onAuthorize: () => sent.promise,
  };
  const { rerender } = render(<CustomerServicePage {...options} />);
  input(screen.getByLabelText("Type your full name to sign electronically"), "Asha Kumar");
  await press(screen.getByRole("checkbox"));
  await click("Approve Front brakes");
  await click("Decline Rear tire");
  await click("Confirm & Authorize Selected Work");
  rerender(
    <CustomerServicePage
      {...options}
      data={{ ...serviceRecord, version: 2, inspectionId: "new" }}
    />,
  );
  await act(async () => {
    sent.resolve({ ok: true });
  });
  expect(screen.queryByText("Your decisions are recorded")).toBeNull();
  expect(screen.getByRole("button", { name: "Approve Front brakes" })).toBeEnabled();
});
const Board = boardRoute.options.component as ComponentType;
const Portal = portalRoute.options.component as ComponentType;
function board(error = false, more = false) {
  const retry = vi.fn();
  const statuses = [{ id: "a", status_code: "APPT", step_order: 1, label: "Appointments" }];
  mock.infinite.mockReturnValue({
    data: { pages: [{ items: [], total: more ? 101 : 0 }] },
    hasNextPage: more,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  });
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "statuses"
      ? { ...empty, data: statuses }
      : k[1] === "appointments"
        ? { isError: error, refetch: retry }
        : k[0] === "customer-auto-match" || k[1] === "active-vehicle-order"
          ? { data: null }
          : empty,
  );
  render(<Board />);
  return retry;
}
it("14 retries failed arrivals without claiming the lane is empty", async () => {
  const retry = board(true);
  expect(screen.queryByText(/No vehicles/)).toBeNull();
  await click("Retry");
  expect(retry).toHaveBeenCalled();
});
it("15 marks partial lane counts", async () => {
  board(false, true);
  await waitFor(() => expect(screen.getByText("0 loaded")).toBeVisible());
  expect(screen.queryByText(/No vehicles/)).toBeNull();
});
it("16 provides a native keyboard toggle for lanes with more orders to load", async () => {
  board(false, true);
  const button = screen.getByRole("button", { name: "Appointments" });
  expect(button.tagName).toBe("BUTTON");
  const keyboard =
    import.meta.env.MODE === "browser" ? (await import("vitest/browser")).userEvent : null;
  button.focus();
  if (keyboard) await act(() => keyboard.keyboard("{Enter}"));
  else fireEvent.click(button);
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(document.getElementById(button.getAttribute("aria-controls")!)).toHaveClass("hidden");
  if (keyboard) {
    await act(() => keyboard.keyboard(" "));
    expect(button).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(document.getElementById(button.getAttribute("aria-controls")!)).toBeVisible(),
    );
  }
});
it("17 gives the native photo input a tab stop", () => {
  render(<InspectionItem {...props} />);
  const photo = screen.getByLabelText("Photo");
  expect(photo).toHaveClass("sr-only");
  photo.focus();
  expect(photo).toHaveFocus();
});
it("queues an offline vehicle check-in as provisional until the server accepts it", async () => {
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "customer-vehicles"
      ? { data: [{ id: "v", year: 2020, make: "Toyota", model: "Camry" }] }
      : k[0] === "customer-auto-match" ||
          k[0] === "customer-search" ||
          k[1] === "active-vehicle-order"
        ? { data: null }
        : empty,
  );
  mock.queue.mockImplementationOnce(async (job) => {
    mock.pending.mockResolvedValue([job]);
    return "persistent";
  });
  try {
    render(
      <QuickAddDialog
        open
        initialData={{ customerId: "c", vehicleId: "v", firstName: "Sam", lastName: "Lee" }}
        onClose={vi.fn()}
      />,
    );
    await click("Check in");
    await waitFor(() => expect(mock.queue).toHaveBeenCalledOnce());
    expect(mock.queue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "checkin",
        requestId: expect.any(String),
        args: expect.objectContaining({ customer: { id: "c" }, vehicle: { id: "v" } }),
      }),
    );
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.navigate).not.toHaveBeenCalled();
  } finally {
    connection.mockRestore();
  }
});
it.each(["browser storage unavailable", "background sync finished first"])(
  "opens the confirmed check-in when %s",
  async (scenario) => {
    const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    mock.query.mockImplementation(({ queryKey: k }) =>
      k[0] === "customer-vehicles"
        ? { data: [{ id: "v", year: 2020, make: "Toyota", model: "Camry" }] }
        : k[0] === "customer-auto-match" ||
            k[0] === "customer-search" ||
            k[1] === "active-vehicle-order"
          ? { data: null }
          : empty,
    );
    if (scenario === "browser storage unavailable")
      mock.queue.mockRejectedValueOnce(new Error("IndexedDB unavailable"));
    mock.rpc.mockResolvedValueOnce({ data: "order-1", error: null });
    try {
      render(
        <QuickAddDialog
          open
          initialData={{ customerId: "c", vehicleId: "v", firstName: "Sam", lastName: "Lee" }}
          onClose={vi.fn()}
        />,
      );
      await click("Check in");
      await waitFor(() => expect(mock.navigate).toHaveBeenCalled());
      expect(mock.rpc).toHaveBeenCalledWith(
        "checkin_order_idempotent",
        expect.objectContaining({ p_request_id: mock.queue.mock.calls[0]?.[0].requestId }),
      );
    } finally {
      connection.mockRestore();
    }
  },
);
it("18 and 19 hydrate linked appointments and recover from vehicle lookup failure", async () => {
  const retry = vi.fn();
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "customer-vehicles"
      ? { isError: true, refetch: retry }
      : k[0] === "customer-auto-match" || k[1] === "active-vehicle-order"
        ? { data: null }
        : empty,
  );
  render(
    <QuickAddDialog
      open
      initialData={appointmentCheckIn({
        ...appointment,
        customer_id: "c",
        vehicle_id: "v",
        note: null,
        bay_id: null,
        promised_pickup_at: null,
      })}
      onClose={vi.fn()}
    />,
  );
  await waitFor(() => expect(screen.getByText("Existing customer")).toBeVisible());
  await waitFor(() => expect(screen.getByText("Existing vehicle")).toBeVisible());
  expect(screen.getByRole("button", { name: "Check in" })).toBeDisabled();
  await click("Retry");
  expect(retry).toHaveBeenCalled();
});
it("30 closes stale move after refreshing both order and board", async () => {
  const statuses = [
    { id: "intake", step_order: 1, label: "Intake" },
    { id: "next", step_order: 2, label: "Next" },
  ];
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "statuses" ? { data: statuses } : empty,
  );
  mock.transition.mockResolvedValue({ ok: false, error: { message: "STALE_VERSION" } });
  const close = vi.fn();
  render(<TransitionDialog order={{ ...order, current_status_id: "intake" }} onClose={close} />);
  await click("Move to Next");
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["order", "ro"] });
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["board"] });
});
it("32 keeps decisions across a visit to chat", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "portal" ? { data: { ...serviceRecord, ok: true } } : empty,
  );
  render(<Portal />);
  await click("Approve Front brakes");
  await click("Chat");
  input(screen.getByLabelText("Message to service advisor"), "Can I collect after 5?");
  await click("Invoice & Pickup");
  await click("Chat");
  expect(screen.getByLabelText("Message to service advisor")).toHaveValue("Can I collect after 5?");
  await click("Inspection");
  expect(screen.getByRole("button", { name: "Approve Front brakes" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
it("05 uses the resolved order currency in the invoice draft", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "service-totals" ? { data: { entryCurrency: "INR" } } : empty,
  );
  render(<BillingPanel order={order} />);
  input(screen.getByLabelText("Description"), "Brakes");
  input(screen.getByLabelText("Unit amount"), "100");
  await click("Add line");
  expect(screen.getByText(/Invoice total/)).toHaveTextContent("₹100.00");
});
it("05 blocks invoice line quantities beyond the server limit", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "service-totals" ? { data: { entryCurrency: "USD" } } : empty,
  );
  render(<BillingPanel order={order} />);
  input(screen.getByLabelText("Description"), "Workshop labor");
  input(screen.getByLabelText("Unit amount"), "100");
  input(screen.getByLabelText("Quantity"), "10001");
  expect(screen.getByRole("button", { name: "Add line" })).toBeDisabled();
});
it("05 records failed collection attempts without presenting them as payments", async () => {
  const invoice = {
    id: "invoice-1",
    repair_order_id: "ro",
    state: "issued",
    number: "INV-1",
    currency: "USD",
    lines: [{ description: "Labor", quantity: 1, unitCents: 5000 }],
    subtotal_cents: 5000,
    tax_cents: 0,
    total_cents: 5000,
    note: "Approved work",
  };
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "invoices"
      ? { data: [invoice], isSuccess: true }
      : k[1] === "payment_records" || k[1] === "payment_attempts"
        ? { data: [], isSuccess: true }
        : k[0] === "service-totals"
          ? { data: { entryCurrency: "USD" } }
          : empty,
  );
  render(<BillingPanel order={order} />);
  input(screen.getByLabelText("Record type"), "failed");
  input(screen.getByLabelText("Amount"), "50");
  input(screen.getByLabelText("Failure reason"), "Issuer declined the attempt");
  await click("Record failed");
  expect(mock.rpc).toHaveBeenCalledWith(
    "record_failed_payment_attempt",
    expect.objectContaining({
      p_invoice: "invoice-1",
      p_order: "ro",
      p_amount_cents: 5000,
      p_reason: "Issuer declined the attempt",
    }),
  );
  expect(screen.getByText(/Net collected/)).toHaveTextContent("$0.00");
});
it("21 ignores archived and ready occupants but retains active assignments", () => {
  const active = { ...order, current_status_id: "intake", bay_id: "bay" };
  expect(
    activeBayOrders(
      [active, { ...active, is_archived: true }, { ...active, current_status_id: "ready" }],
      [{ id: "ready", is_terminal: true } as Status],
    ),
  ).toEqual([active]);
});
it("24 the former technician can still stop their running clock", () => {
  mock.assign = false;
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "labor_entries"
      ? { data: [{ id: "entry", user_id: "user", started_at: new Date().toISOString() }] }
      : empty,
  );
  render(<RepairWorkPanel order={{ ...order, assigned_technician_id: "other" }} />);
  expect(screen.getByRole("button", { name: "Stop labor clock" })).toBeEnabled();
});

it("09 an empty booking response clears the selection and refreshes pickup slots", async () => {
  const slot = "2027-01-01T10:00:00.000Z";
  const refetch = vi.fn();
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "customer-collection" ? { data: { slots: [slot], booking: null }, refetch } : empty,
  );
  mock.customer.mockResolvedValue({ ok: true, data: { booking: null } });
  render(
    <CustomerBillingAndCollection
      token="test"
      complete
      currency="USD"
      locale="en-US"
      timezone="UTC"
    />,
  );
  const select = screen.getByRole("combobox");
  input(select, slot);
  await click("Confirm Pickup Time");
  expect(await screen.findByText(/Pickup was not confirmed/)).toBeVisible();
  expect(select).toHaveValue("");
  expect(refetch).toHaveBeenCalledOnce();
  expect(screen.queryByText(/time is booked/)).toBeNull();
});

it("34 sending a note uses the returned thread without polling again", async () => {
  const thread = [{ body: "New note" }];
  mock.customer.mockResolvedValue({ ok: true, data: thread });
  render(<CustomerConversation token="test" complete={false} />);
  input(screen.getByRole("textbox"), "New note");
  await click("Send Note");
  await waitFor(() =>
    expect(mock.setQueryData).toHaveBeenCalledWith(["customer-conversation", "test"], thread),
  );
  expect(mock.customer).toHaveBeenCalledOnce();
  expect(empty.refetch).not.toHaveBeenCalled();
});

it("21 the labor bay selector allows a bay released by a terminal order", async () => {
  const statuses = [
    { id: "start", label: "Start", step_order: 1 },
    { id: "labor", label: "Labor", status_code: "IN_LABOR", step_order: 2 },
    { id: "ready", label: "Ready", step_order: 3, is_terminal: true },
  ];
  mock.query.mockImplementation(({ queryKey: k }) => ({
    data:
      k[0] === "statuses"
        ? statuses
        : k[0] === "bays"
          ? [{ id: "bay", name: "Lift one" }]
          : k[0] === "board"
            ? [{ id: "other", bay_id: "bay", current_status_id: "ready" }]
            : [],
  }));
  render(<TransitionDialog order={{ ...order, current_status_id: "start" }} onClose={vi.fn()} />);
  const select = screen.getAllByRole("combobox")[1]!;
  if (import.meta.env.MODE === "browser") await press(select);
  else {
    HTMLElement.prototype.scrollIntoView ??= vi.fn();
    fireEvent.keyDown(select, { key: "Enter" });
  }
  const option = await screen.findByRole("option", { name: "Lift one" });
  expect(option).not.toHaveAttribute("data-disabled");
  if (import.meta.env.MODE === "browser") await press(option);
  else fireEvent.keyDown(option, { key: "Enter" });
  expect(select).toHaveTextContent("Lift one");
});

it("starting an inspection refreshes the order status, board, and history", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "dvi"
      ? { data: null, isLoading: false, isError: false }
      : k[0] === "dvi-templates"
        ? {
            data: [{ id: "tpl", title: "Standard", is_default: true }],
            isPending: false,
            isError: false,
          }
        : empty,
  );
  render(<InspectionPanel order={order} onPendingChange={vi.fn()} />);
  await click("Start inspection");
  await waitFor(() =>
    expect(mock.rpc).toHaveBeenCalledWith("dvi_start", { p_order: "ro", p_template: "tpl" }),
  );
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["order", "ro"] });
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["history", "ro"] });
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["board"] });
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["dvi", "ro"] });
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["dvi-versions", "ro"] });
});

it("a stale Start inspection request switches to archived mode when another session archives the order", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "dvi"
      ? { data: null }
      : k[0] === "dvi-templates"
        ? { data: [{ id: "tpl", title: "Standard", is_default: true }] }
        : empty,
  );
  mock.rpc.mockResolvedValue({ error: { message: "ORDER_ARCHIVED" } });
  render(<InspectionPanel order={order} onPendingChange={vi.fn()} />);
  await click("Start inspection");
  expect(await screen.findByText(/No inspection was started/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Start inspection" })).toBeNull();
  expect(mock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["order", "ro"] });
});

it("archived published inspections keep recorded decisions without acknowledgment or revision controls", async () => {
  const data = {
    dvi: { id: "d", version: 1, sent_at: "2026-01-01", customer_authorized_at: "2026-01-02" },
    items: [item],
    template: null,
  };
  mock.query.mockImplementation(({ queryKey: k }) => (k[0] === "dvi" ? { data } : empty));
  render(<InspectionPanel order={{ ...order, is_archived: true }} onPendingChange={vi.fn()} />);
  expect(await screen.findByText(/Customer decisions recorded/)).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: /Acknowledge customer decisions|Create revised estimate/,
    }),
  ).toBeNull();
});

it.each(["completed", "archived"])(
  "%s orders preserve work history without unreachable edits",
  (state) => {
    mock.query.mockImplementation(({ queryKey: k }) =>
      k[1] === "work_tasks" ? { data: [{ id: "t", title: "QA repair", state: "done" }] } : empty,
    );
    render(
      <RepairWorkPanel
        order={{ ...order, is_archived: state === "archived", qc_status: "passed" }}
        completed={state === "completed"}
      />,
    );
    expect(screen.getByText("QA repair")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Quality control: passed");
    expect(
      screen.queryByRole("button", {
        name: /Return for rework|Start labor clock|Record QC outcome/,
      }),
    ).toBeNull();
  },
);
it("approved work waits for advisor acknowledgment and active work before starting labor", () => {
  const fixture: { acknowledgment?: string; state: string } = { state: "pending" };
  mock.query.mockImplementation(({ queryKey: key }) => {
    if (key[1] === "repair-context")
      return {
        data: {
          approved: ["finding"],
          sent: "sent",
          authorized: "approved",
          acknowledged: fixture.acknowledgment,
        },
      };
    if (key[1] === "work_tasks")
      return {
        data: [{ id: "task", dvi_item_id: "finding", title: "Front brakes", state: fixture.state }],
      };
    return empty;
  });

  const { rerender } = render(<RepairWorkPanel order={order} />);
  expect(screen.getByText("Awaiting advisor acknowledgment")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Start / resume" })).toBeNull();
  expect(screen.getByRole("button", { name: "Start labor clock" })).toBeDisabled();

  fixture.acknowledgment = "acknowledged";
  rerender(<RepairWorkPanel order={order} />);
  expect(screen.getByRole("button", { name: "Start / resume" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Start labor clock" })).toBeDisabled();

  fixture.state = "working";
  rerender(<RepairWorkPanel order={order} />);
  expect(screen.getByRole("button", { name: "Start labor clock" })).toBeEnabled();
});

it("offers a repair handoff only when every requested part is resolved", async () => {
  let state = "backordered";
  mock.query.mockImplementation(({ queryKey: key }) =>
    key[1] === "part_requests"
      ? { data: [{ id: "part", title: "Front brake pads", state }] }
      : empty,
  );
  const resume = vi.fn();
  const { rerender } = render(<PartsPanel order={order} onResumeRepairs={resume} />);
  expect(screen.queryByRole("button", { name: "Resume repairs" })).toBeNull();
  state = "received";
  rerender(<PartsPanel order={order} onResumeRepairs={resume} />);
  await click("Resume repairs");
  expect(resume).toHaveBeenCalledOnce();
  state = "returned";
  rerender(<PartsPanel order={order} onResumeRepairs={resume} />);
  expect(screen.queryByRole("button", { name: "Resume repairs" })).toBeNull();
});

it("a technician can stop an existing clock on an archived order", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "labor_entries"
      ? { data: [{ id: "e", user_id: "user", started_at: new Date().toISOString() }] }
      : empty,
  );
  render(<RepairWorkPanel order={{ ...order, is_archived: true }} />);
  expect(screen.getByRole("button", { name: "Stop labor clock" })).toBeEnabled();
});

it("archived parts remain visible without order or update controls", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "part_requests"
      ? { data: [{ id: "part", title: "QA filter", quantity: 1, state: "requested" }] }
      : empty,
  );
  render(<PartsPanel order={{ ...order, is_archived: true }} />);
  expect(screen.getByText(/QA filter/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Request part" })).toBeNull();
  expect(screen.queryByLabelText("Supplier")).toBeNull();
});

it("distinguishes pending billing, void history and a replacement invoice", () => {
  const history = [{ state: "void" }];
  expect(invoiceStatus([])).toBe("Pending");
  expect(invoiceStatus(history)).toBe("Voided");
  expect(invoiceStatus([...history, { state: "issued" }])).toBe("Issued");
});

it("a voided invoice keeps its number reserved and a new draft requires a unique one", async () => {
  const invoice = {
    lines: [],
    state: "void",
    currency: "INR",
    total_cents: 100,
    subtotal_cents: 100,
    tax_cents: 0,
  };
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "invoices"
      ? {
          data: [
            { ...invoice, id: "a", number: "INV-1021" },
            { ...invoice, id: "b", number: "INV-1021-2" },
          ],
        }
      : k[0] === "service-totals"
        ? { data: { entryCurrency: "INR" } }
        : { ...empty, isSuccess: true },
  );
  render(<BillingPanel order={{ ...order, ro_number: "1021" }} />);
  expect(screen.getAllByText(/Nothing due/)).toHaveLength(2);
  expect(screen.queryByText(/Balance/)).toBeNull();
  const number = screen.getByLabelText("Invoice number");
  expect(number).toHaveValue("INV-1021-3");
  input(screen.getByLabelText("Description"), "QA repair");
  input(screen.getByLabelText("Unit amount"), "1");
  await click("Add line");
  input(screen.getByLabelText("Invoice / difference explanation"), "QA replacement");
  const issue = screen.getByRole("button", { name: "Issue invoice" });
  expect(issue).toBeEnabled();
  input(number, " INV-1021 ");
  expect(issue).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("already used");
  input(number, "INV-1021-3");
  expect(issue).toBeEnabled();
});

it("an advisor can queue a new finding after a lost reply with the same request ID", async () => {
  mock.rpc.mockRejectedValueOnce(new Error("Network offline"));
  render(<InspectionItem {...props} item={undefined} />);
  await click("Now");
  await screen.findByText("Retry save");
  const [name, args] = mock.rpc.mock.calls[0]!;
  expect(name).toBe("create_dvi_finding");
  expect(args.p_request_id).toBeTruthy();
  await click("Queue edit on this device");
  expect(mock.queue).toHaveBeenCalledWith(
    expect.objectContaining({
      requestId: args.p_request_id,
      userId: "user",
      shopId: "shop",
      args: expect.objectContaining({ p_condition: "red", p_title: "Pads" }),
    }),
  );
});
it("an advisor can add notes and a price to a queued template finding", async () => {
  render(
    <InspectionItem
      {...props}
      item={undefined}
      queued={{
        id: "job",
        requestId: "same",
        userId: "user",
        shopId: "shop",
        kind: "finding",
        createdAt: "2026-01-01",
        title: "Pads",
        args: {
          p_dvi: "d",
          p_category: "Brakes",
          p_title: "Pads",
          p_condition: "red",
          p_notes: "Front",
          p_cost: 45,
        },
      }}
    />,
  );
  expect(await screen.findByDisplayValue("Front")).toBeVisible();
  expect(screen.getByText("Queued on this device")).toBeVisible();
  input(screen.getByPlaceholderText("Estimated price"), "50");
  await click("Save changes");
  expect(mock.queue).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "job",
      requestId: "same",
      args: expect.objectContaining({ p_notes: "Front", p_cost: 50 }),
    }),
  );
});

it("shows the outstanding balance, isolates invoice printing and closes completed pickup", async () => {
  const invoice = {
    id: "first",
    number: "A1",
    currency: "USD",
    lines: [],
    taxCents: 0,
    totalCents: 12000,
    collectedCents: 4500,
  };
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "customer-collection"
      ? { data: { collected: true, slots: [] } }
      : k[0] === "customer-billing"
        ? { data: [invoice, { ...invoice, id: "second", number: "A2", collectedCents: 12000 }] }
        : empty,
  );
  render(
    <CustomerBillingAndCollection
      token="x"
      complete
      currency="USD"
      locale="en-US"
      timezone="UTC"
    />,
  );
  expect(screen.getByText("Outstanding balance").parentElement).toHaveTextContent("$75.00");
  await waitFor(() => expect(screen.getByText("Paid in full")).toBeVisible());
  await waitFor(() => expect(screen.getByText("Vehicle collected")).toBeVisible());
  expect(screen.queryByRole("combobox")).toBeNull();
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  try {
    await press(screen.getAllByRole("button", { name: "Print / PDF" })[0]!);
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelectorAll("[data-print-invoice]")).toHaveLength(1);
    expect(document.querySelector("[data-print-invoice]")).toHaveTextContent("#A1");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.querySelector("[data-print-invoice]")).toBeNull();
  } finally {
    print.mockRestore();
  }
});
it("only offers key handover once the vehicle is ready for pickup", () => {
  let ready = false;
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "appointments"
      ? { data: [{ ...appointment, kind: "collection", state: "arrived", repair_order_id: "ro" }] }
      : k[0] === "statuses"
        ? { data: [{ id: "end", is_terminal: true }] }
        : k[0] === "board"
          ? {
              data: [
                { ...order, current_status_id: ready ? "end" : "working", qc_status: "passed" },
              ],
            }
          : empty,
  );
  const { rerender } = render(<Schedule />);
  expect(screen.getByRole("button", { name: "Confirm key handover" })).toBeDisabled();
  ready = true;
  rerender(<Schedule />);
  expect(screen.getByRole("button", { name: "Confirm key handover" })).toBeEnabled();
});

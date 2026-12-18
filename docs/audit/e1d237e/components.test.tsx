// Diagnostic assertions for e1d237e. A green result reproduces the described defect.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { it, vi, expect, beforeEach } from "vitest";
import type { ComponentType, ReactNode } from "react";
import type { BoardOrder } from "@/lib/shop-data";
import { TransitionDialog } from "@/components/board/TransitionDialog";
import { Route } from "@/routes/_authenticated/schedule";
import { CustomerServicePage } from "@/components/portal/CustomerServicePage";
import { CustomerConversation } from "@/components/portal/CustomerConversation";
import { DocumentsPanel } from "@/components/ro/DocumentsPanel";
import { BillingPanel } from "@/components/operations/BillingPanel";
import { InspectionPanel } from "@/components/ro/InspectionPanel";
import { InspectionItem } from "@/components/ro/InspectionItem";
import { serviceRecord } from "@/test/fixtures/service-record";

const mock = vi.hoisted(() => ({
  transition: vi.fn(),
  checkin: vi.fn(),
  rpc: vi.fn(),
  upload: vi.fn(),
  customer: vi.fn(),
  invalidateQueries: vi.fn(),
  queue: vi.fn(),
  query: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mock.rpc } }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    me: {
      userId: "user",
      shop: { id: "shop", country_code: "US", currency_code: "USD", locale: "en-US" },
    },
    can: () => true,
  }),
}));
vi.mock("@/lib/offline-inspections", () => ({
  queueInspection: mock.queue,
  pendingInspections: async () => [],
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
  useQuery: mock.query,
  useQueryClient: () => mock,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  useNavigate: () => mock.navigate,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
const Schedule = Route.options.component as ComponentType;
const order = { id: "ro", shop_id: "shop" } as BoardOrder;
const input = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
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
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  mock.query.mockReturnValue(empty);
  mock.rpc.mockReset().mockResolvedValue({ error: null });
});
it("clearing the promised pickup crashes the booking render", () => {
  const { container } = render(<Schedule />);
  click("Book Appointment");
  expect(() => input(container.querySelectorAll('input[type="datetime-local"]')[1]!, "")).toThrow(
    RangeError,
  );
});
it("clearing the arrival crashes the rescheduling render", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "appointments" ? { data: [appointment] } : empty,
  );
  const { container } = render(<Schedule />);
  click("Reschedule");
  expect(() => input(container.querySelector('input[type="datetime-local"]')!, "")).toThrow(
    RangeError,
  );
});
it("booking a second visit retains the first visit's note", async () => {
  render(<Schedule />);
  click("Tomorrow");
  click("Book Appointment");
  input(screen.getByLabelText("Customer / Vehicle Name"), "Sam Lee");
  input(screen.getByLabelText("Contact Phone"), "+14155552671");
  input(screen.getByLabelText("Visit Note"), "Sam only");
  click("Confirm Booking");
  await screen.findByRole("button", { name: "Book Appointment" });
  click("Book Appointment");
  expect(screen.getByLabelText("Visit Note")).toHaveValue("Sam only");
});
it("a schedule rerender clears the open appointment check-in draft", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "appointments"
      ? { data: [{ ...appointment, state: "arrived" }] }
      : k[0] === "customer-auto-match" || k[1] === "active-vehicle-order"
        ? { data: null }
        : empty,
  );
  const { rerender } = render(<Schedule />);
  click("Check in");
  input(document.getElementById("qa-make")!, "Honda");
  expect(document.getElementById("qa-make")).toHaveValue("Honda");
  rerender(<Schedule />);
  expect(document.getElementById("qa-make")).toHaveValue("");
});
it("Retry after an invalid replacement shares the previously selected PDF", async () => {
  mock.upload.mockResolvedValue({ ok: true });
  render(<DocumentsPanel order={order} />);
  const el = screen.getByLabelText("Document file");
  const content = "%PDF-1.4\n%%EOF";
  for (const file of [
    new File([content], "A.pdf", { type: "application/pdf" }),
    new File([new Uint8Array(10485761)], "B.pdf", { type: "application/pdf" }),
  ])
    fireEvent.change(el, { target: { files: [file] } });
  click("Retry upload");
  await waitFor(() =>
    expect(mock.upload).toHaveBeenCalledWith({
      data: expect.objectContaining({ title: "A", base64: btoa(content) }),
    }),
  );
});
it("an unpaid balance and enabled void appear while the payment query is still loading", () => {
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
  expect(screen.getByText(/Balance \$100.00/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Void invoice" })).toBeEnabled();
});
it("an inspection query error renders the unstarted state", () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[0] === "dvi"
      ? { isError: true, error: new Error("Offline") }
      : {
          ...empty,
          data: k[0] === "dvi-templates" ? [{ id: "t", title: "Test", is_default: true }] : [],
        },
  );
  render(<InspectionPanel order={order} onPendingChange={vi.fn()} />);
  expect(screen.getByText("No inspection started for this vehicle yet.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Start inspection" })).toBeEnabled();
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
it("load saved version leaves the old timestamp on the next edit", async () => {
  mock.rpc.mockResolvedValue({ error: { message: "STALE_VERSION" } });
  const { rerender } = render(<InspectionItem {...props} />);
  input(screen.getByPlaceholderText("Notes for the customer"), "Mine");
  rerender(
    <InspectionItem
      {...props}
      item={{ ...item, updated_at: "2026-01-02T00:00:00Z", technician_notes: "Theirs" }}
    />,
  );
  click("Save changes");
  await screen.findByText("Keep my edits after review");
  click("Load saved version");
  expect(screen.getByPlaceholderText("Notes for the customer")).toHaveValue("Theirs");
  input(screen.getByPlaceholderText("Notes for the customer"), "After reload");
  await act(async () => {
    click("Save changes");
  });
  expect(mock.rpc).toHaveBeenLastCalledWith(
    "save_dvi_item",
    expect.objectContaining({ p_notes: "After reload", p_expected_updated_at: item.updated_at }),
  );
});
it("a failed condition change is replaced with the old condition on retry", async () => {
  mock.rpc.mockResolvedValue({ error: { message: "Offline" } });
  render(<InspectionItem {...props} />);
  input(screen.getByPlaceholderText("Notes for the customer"), "New");
  click("Soon");
  await screen.findByText("Retry save");
  await act(async () => {
    click("Retry save");
  });
  expect(mock.rpc.mock.calls.map((call) => call[1].p_condition)).toEqual(["yellow", "red"]);
});
it("chat success wipes the next message typed in flight", async () => {
  const sent = deferred<{ ok: boolean }>();
  mock.customer.mockReturnValue(sent.promise);
  render(<CustomerConversation token="test" complete={true} />);
  input(screen.getByRole("textbox"), "A");
  click("Send Note");
  input(screen.getByRole("textbox"), "B");
  await act(async () => {
    sent.resolve({ ok: true });
  });
  expect(screen.getByRole("textbox")).toHaveValue("");
});
it("the customer can reverse a decision while the opposite decision is being submitted", async () => {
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
  fireEvent.click(screen.getByRole("checkbox"));
  click("Approve Front brakes");
  click("Decline Rear tire");
  click("Confirm & Authorize Selected Work");
  click("Decline Front brakes");
  expect(screen.getByRole("button", { name: "Decline Front brakes" })).toHaveAttribute(
    "aria-pressed",
    "true",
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

it("switching from ready to appointment submits a hidden signoff", async () => {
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
  fireEvent.click(screen.getByRole("checkbox"));
  click("Appointment Booked");
  expect(screen.queryByRole("checkbox")).toBeNull();
  await act(async () => {
    click("Move to Appointment Booked");
  });
  expect(mock.transition).toHaveBeenCalledWith({
    data: expect.objectContaining({ statusId: "appt", qcSignoff: true }),
  });
});
it("a completed record simultaneously offers approval and says work is complete", () => {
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
  expect(screen.getByText(/All work is completed/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Approve Front brakes" })).toBeEnabled();
});
it("staff estimate counts a priced Good item which the portal excludes", async () => {
  const data = {
    dvi: { id: "d", version: 1 },
    template: { title: "Test", categories: [] },
    items: [{ ...item, condition: "green" }],
  };
  mock.query.mockImplementation(({ queryKey: k }) => (k[0] === "dvi" ? { data } : { ...empty }));
  render(<InspectionPanel order={order} onPendingChange={vi.fn()} />);
  await act(async () => {});
  expect(screen.getByText(/estimate \$50.00/)).toBeVisible();
});
it("cancel during a pending appointment check-in still navigates on success", async () => {
  mock.query.mockImplementation(({ queryKey: k }) =>
    k[1] === "appointments"
      ? { data: [{ ...appointment, state: "arrived" }] }
      : k[0] === "customer-auto-match" || k[1] === "active-vehicle-order"
        ? { data: null }
        : empty,
  );
  const sent = deferred<{ ok: boolean; data: { orderId: string } }>();
  mock.checkin.mockReturnValue(sent.promise);
  render(<Schedule />);
  click("Check in");
  for (const [key, value] of Object.entries({ make: "Honda", model: "Civic", year: "2020" }))
    input(document.getElementById("qa-" + key)!, value);
  click("Check in");
  expect(mock.checkin).toHaveBeenCalled();
  click("Cancel");
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => {
    sent.resolve({ ok: true, data: { orderId: "ro" } });
  });
  expect(mock.navigate).toHaveBeenCalledWith({ to: "/ro/$orderId", params: { orderId: "ro" } });
});
it("a delayed approval response for the previous version marks the new version submitted", async () => {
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
  fireEvent.click(screen.getByRole("checkbox"));
  click("Approve Front brakes");
  click("Decline Rear tire");
  click("Confirm & Authorize Selected Work");
  rerender(
    <CustomerServicePage
      {...options}
      data={{ ...serviceRecord, version: 2, inspectionId: "new" }}
    />,
  );
  await act(async () => {
    sent.resolve({ ok: true });
  });
  expect(screen.getByText("Your decisions are recorded")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Approve Front brakes" })).toBeNull();
});

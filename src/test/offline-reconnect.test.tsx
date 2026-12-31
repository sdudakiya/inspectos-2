import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { OfflineInspectionQueue } from "@/components/operations/OfflineInspectionQueue";
import type { OfflineJob } from "@/lib/offline-inspections";

const outbox = vi.hoisted(() => ({
  pendingInspections: vi.fn(),
  syncInspections: vi.fn(),
  discardInspection: vi.fn(),
  can: vi.fn((_permission: string) => true),
}));

vi.mock("@/lib/offline-inspections", () => outbox);
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    me: { userId: "advisor", shop: { id: "shop", name: "QA shop" } },
    can: outbox.can,
  }),
}));

it("syncs once when the queued finding becomes visible after reconnect", async () => {
  const finding: OfflineJob = {
    id: "finding",
    kind: "finding",
    shopId: "shop",
    userId: "advisor",
    createdAt: "2026-12-26",
    title: "Brake pads",
    args: {
      p_dvi: "draft",
      p_category: "Brakes",
      p_title: "Brake pads",
      p_condition: "yellow",
      p_notes: "",
      p_cost: 100,
    },
  };
  let online = false;
  const connection = vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  let completeRead!: (jobs: OfflineJob[]) => void;
  const delayedRead = new Promise<OfflineJob[]>((resolve) => {
    completeRead = resolve;
  });
  outbox.pendingInspections.mockResolvedValueOnce([]).mockReturnValue(delayedRead);
  outbox.syncInspections.mockImplementation(async () => {
    outbox.pendingInspections.mockResolvedValue([]);
    window.dispatchEvent(new Event("inspection-outbox"));
    return 1;
  });

  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <OfflineInspectionQueue />
      </QueryClientProvider>,
    );
    await screen.findByText(
      /parts requests, invoices, payment records, inspection edits, appointments and stock adjustments can be queued/,
    );
    act(() => window.dispatchEvent(new Event("inspection-outbox")));
    act(() => {
      online = true;
      window.dispatchEvent(new Event("online"));
    });
    expect(outbox.syncInspections).not.toHaveBeenCalled();

    await act(async () => completeRead([finding]));
    await waitFor(() => expect(screen.queryByLabelText("Offline work outbox")).toBeNull());
    expect(outbox.syncInspections).toHaveBeenCalledExactlyOnceWith("advisor", "shop", true);
  } finally {
    connection.mockRestore();
  }
});

it("shows queued part details instead of describing the action as labor", async () => {
  const partRequest: OfflineJob = {
    id: "part-request",
    kind: "work_action",
    requestId: "request-id",
    shopId: "shop",
    userId: "advisor",
    createdAt: "2026-12-26",
    title: "Part request · Brake pads",
    error: "Pending server sync",
    args: {
      action: "part_create",
      orderId: "order",
      data: { title: "Brake pads", sku: "PAD-001", quantity: 2 },
    },
  };
  outbox.pendingInspections.mockResolvedValue([partRequest]);

  render(
    <QueryClientProvider client={new QueryClient()}>
      <OfflineInspectionQueue />
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByText("View queued details"));
  expect(screen.getByText(/Part request · Brake pads · PAD-001 · Qty 2/)).toBeVisible();
  expect(screen.queryByText(/Labor ·/)).toBeNull();
});

it("allows billing-only staff to sync queued invoices", async () => {
  const invoice: OfflineJob = {
    id: "invoice-job",
    kind: "work_action",
    requestId: "invoice-request",
    shopId: "shop",
    userId: "advisor",
    createdAt: "2026-12-26",
    title: "Invoice issue",
    args: {
      action: "invoice",
      orderId: "order",
      data: { number: "INV-204", lines: [], taxCents: 0 },
    },
  };
  outbox.can.mockImplementation((permission) => permission === "reports.shop");
  outbox.pendingInspections.mockResolvedValue([invoice]);
  outbox.syncInspections.mockResolvedValue(1);

  render(
    <QueryClientProvider client={new QueryClient()}>
      <OfflineInspectionQueue />
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByText("View queued details"));
  expect(await screen.findByText(/Invoice · INV-204/)).toBeVisible();
  await waitFor(() => expect(outbox.syncInspections).toHaveBeenCalledWith("advisor", "shop", true));
  expect(screen.getByRole("button", { name: "Sync queued work" })).toBeEnabled();
});

it("shows an offline status to staff who cannot queue workshop edits", async () => {
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  outbox.can.mockReturnValue(false);
  outbox.pendingInspections.mockResolvedValue([]);

  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <OfflineInspectionQueue />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("Offline · workshop data may be out of date until you reconnect"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Sync queued work" })).toBeNull();
  } finally {
    connection.mockRestore();
    outbox.can.mockImplementation((_permission: string) => true);
  }
});

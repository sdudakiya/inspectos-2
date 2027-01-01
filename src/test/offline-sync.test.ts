import { it, expect, vi, afterEach } from "vitest";
import {
  discardInspection,
  pendingForUser,
  pendingInspections,
  queueInspection,
  syncInspections,
  type OfflineJob,
} from "@/lib/offline-inspections";
const save = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (name: string, args: unknown) =>
      name === "current_shop_id" ? { data: "shop" } : save(name, args),
    auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
  },
}));
// Minimal IDB request lifecycle for the outbox. Each read receives a snapshot.
function installStore() {
  const rows = new Map<string, OfflineJob>();
  const db = {
    close: vi.fn(),
    transaction() {
      const tx = { oncomplete: () => {}, objectStore: () => store };
      function request(result: unknown) {
        const req = Object.assign(new EventTarget(), { result, onsuccess: () => {} });
        queueMicrotask(() => {
          req.dispatchEvent(new Event("success"));
          req.onsuccess();
          tx.oncomplete();
        });
        return req;
      }
      const store = {
        getAll: () => request([...rows.values()]),
        get: (key: string) => request(rows.get(key)),
        put: (job: OfflineJob) => {
          rows.set(job.id, job);
          return request(job.id);
        },
        delete: (key: string) => {
          rows.delete(key);
          return request(undefined);
        },
      };
      return tx;
    },
  };
  vi.stubGlobal("indexedDB", {
    open: () => {
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
});
function findingJob(): OfflineJob {
  return {
    id: "finding",
    kind: "finding",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Pads",
    args: {
      p_dvi: "d",
      p_category: "Brakes",
      p_title: "Pads",
      p_condition: "red",
      p_cost: 100,
      p_notes: "Replace",
    },
  };
}
it.each([
  [true, "persistent"],
  [false, "best-effort"],
] as const)("reports browser storage persistence accurately (%s)", async (grant, durability) => {
  installStore();
  const persist = vi.fn(async () => grant);
  vi.stubGlobal("navigator", {
    storage: { persisted: async () => false, persist },
  });

  expect(await queueInspection(findingJob())).toBe(durability);
  expect(persist).toHaveBeenCalledOnce();
  expect(await pendingInspections("user", "shop")).toHaveLength(1);
});
it("shows only the signed-in user's pending work in offline recovery", async () => {
  installStore();
  await queueInspection(findingJob());
  await queueInspection({ ...findingJob(), id: "other-user", userId: "other" });
  expect(await pendingForUser("user")).toEqual([expect.objectContaining({ id: "finding" })]);
});
it("syncs an appointment with the original idempotency key and clears it only after acceptance", async () => {
  installStore();
  const job: OfflineJob = {
    id: "appointment:booking-request",
    kind: "appointment",
    requestId: "booking-request",
    userId: "user",
    shopId: "shop",
    title: "Sam Lee",
    createdAt: "2026-01-01",
    args: {
      title: "Sam Lee",
      phone: "+14155552671",
      kind: "service",
      startsAt: "2027-01-01T10:00:00.000Z",
      endsAt: "2027-01-01T10:30:00.000Z",
      promisedPickupAt: null,
      bayId: null,
    },
  };
  await queueInspection(job);
  save.mockResolvedValueOnce({ error: null });

  expect(await syncInspections("user", "shop")).toBe(1);
  expect(save).toHaveBeenCalledWith(
    "book_appointment",
    expect.objectContaining({
      p_request_id: "booking-request",
      p_data: job.args,
    }),
  );
  expect(await pendingInspections("user", "shop")).toEqual([]);
});
it("retries an appointment action with the original idempotency request", async () => {
  installStore();
  const requestId = crypto.randomUUID();
  const data = {
    id: "appointment-1",
    state: "cancelled",
  };
  await queueInspection({
    id: `appointment-action:${requestId}`,
    requestId,
    kind: "appointment_action",
    appointmentId: "appointment-1",
    action: "appointment_state",
    data,
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Appointment status change",
  });
  save
    .mockClear()
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ data: {}, error: null });
  expect(await syncInspections("user", "shop")).toBe(0);
  expect(await syncInspections("user", "shop")).toBe(1);
  const expected = [
    "appointment_action_idempotent",
    {
      p_request_id: requestId,
      p_appointment: "appointment-1",
      p_action: "appointment_state",
      p_data: data,
    },
  ];
  expect(save.mock.calls).toEqual([expected, expected]);
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it.each([true, false])("08 a newer edit survives an older sync (success %s)", async (success) => {
  if (!globalThis.indexedDB) installStore();
  const job: OfflineJob = {
    id: "same",
    kind: "finding",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Pads",
    args: {
      p_dvi: "d",
      p_category: "Brakes",
      p_title: "Pads",
      p_cost: 100,
      p_condition: "red",
      p_notes: "A",
    },
  };
  await queueInspection(job);
  save.mockImplementationOnce(async () => {
    await queueInspection({ ...job, args: { ...job.args, p_notes: "B" } });
    return { error: success ? null : { message: "offline" } };
  });
  await syncInspections("user", "shop");
  expect(await pendingInspections("user", "shop")).toMatchObject([{ args: { p_notes: "B" } }]);
  save.mockResolvedValue({ error: null });
  await syncInspections("user", "shop");
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it("reuses the advisor receipt after a lost server response", async () => {
  if (!globalThis.indexedDB) installStore();
  const requestId = crypto.randomUUID();
  await queueInspection({
    id: requestId,
    requestId,
    kind: "finding",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Pads",
    args: {
      p_dvi: "d",
      p_category: "Brakes",
      p_title: "Pads",
      p_condition: "red",
      p_cost: 100,
      p_notes: "Replace",
    },
  });
  save
    .mockClear()
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ error: null });
  expect(await syncInspections("user", "shop")).toBe(0);
  expect(await syncInspections("user", "shop")).toBe(1);
  expect(save.mock.calls[0]).toEqual([
    "create_dvi_finding",
    expect.objectContaining({ p_request_id: requestId }),
  ]);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it("retries an offline vehicle check-in with its original idempotency key", async () => {
  if (!globalThis.indexedDB) installStore();
  const requestId = crypto.randomUUID();
  const args = {
    customer: { firstName: "Sam", lastName: "Lee", phoneMobile: "+14155552671", email: "" },
    vehicle: { year: 2020, make: "Toyota", model: "Camry" },
    waitType: "dropoff" as const,
  };
  await queueInspection({
    id: "checkin:" + requestId,
    requestId,
    kind: "checkin",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Sam Lee · Toyota Camry",
    args,
  });
  save
    .mockClear()
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ data: "order-1", error: null });
  expect(await syncInspections("user", "shop")).toBe(0);
  let accepted: string | undefined;
  expect(
    await syncInspections("user", "shop", false, (_job, orderId) => {
      accepted = orderId;
    }),
  ).toBe(1);
  expect(accepted).toBe("order-1");
  expect(save.mock.calls).toEqual([
    ["checkin_order_idempotent", { p_request_id: requestId, p_data: args }],
    ["checkin_order_idempotent", { p_request_id: requestId, p_data: args }],
  ]);
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it("syncs a queued order transition with its idempotency request", async () => {
  if (!globalThis.indexedDB) installStore();
  const requestId = crypto.randomUUID();
  const args = {
    p_order: "order-1",
    p_status: "status-2",
    p_expected_version: 4,
    p_notes: "Diagnosis complete",
  };
  await queueInspection({
    id: "transition:" + requestId,
    requestId,
    kind: "transition",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "RO #1001 → Diagnosis",
    args,
  });
  save.mockClear().mockResolvedValue({ data: { orderId: "order-1", version: 5 }, error: null });
  expect(await syncInspections("user", "shop")).toBe(1);
  expect(save).toHaveBeenCalledWith("transition_order_idempotent", {
    p_request_id: requestId,
    ...args,
  });
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it("syncs a stock adjustment with its original idempotency request", async () => {
  if (!globalThis.indexedDB) installStore();
  const requestId = crypto.randomUUID();
  const args = { sku: "PAD-1", title: "Brake pads", quantity: 4, note: "Opening count" };
  await queueInspection({
    id: "stock:" + requestId,
    requestId,
    kind: "stock",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Stock adjustment · PAD-1",
    args,
  });
  save.mockClear().mockResolvedValue({ data: {}, error: null });
  expect(await syncInspections("user", "shop")).toBe(1);
  expect(save).toHaveBeenCalledWith("adjust_stock_idempotent", {
    p_request_id: requestId,
    p_data: args,
  });
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it("retries a repair task action with the original idempotency request", async () => {
  if (!globalThis.indexedDB) installStore();
  const requestId = crypto.randomUUID();
  const args = {
    action: "task" as const,
    orderId: "order-1",
    data: { id: "task-1", state: "working", note: "Repair started" },
  };
  await queueInspection({
    id: "work:" + requestId,
    requestId,
    kind: "work_action",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Repair task change",
    args,
  });
  save
    .mockClear()
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ data: {}, error: null });
  expect(await syncInspections("user", "shop")).toBe(0);
  expect(await syncInspections("user", "shop")).toBe(1);
  const expected = [
    "operations_action_idempotent",
    {
      p_request_id: requestId,
      p_action: "task",
      p_order: "order-1",
      p_data: args.data,
    },
  ];
  expect(save.mock.calls).toEqual([expected, expected]);
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it("syncs a queued invoice through the transactional action receipt", async () => {
  if (!globalThis.indexedDB) installStore();
  const requestId = crypto.randomUUID();
  const args = {
    action: "invoice" as const,
    orderId: "order-1",
    data: {
      number: "INV-104",
      lines: [{ description: "Brake pads", quantity: 1, unitCents: 24000 }],
      taxCents: 0,
      note: "Approved repair work",
    },
  };
  await queueInspection({
    id: `action:${requestId}`,
    requestId,
    kind: "work_action",
    shopId: "shop",
    userId: "user",
    createdAt: "2026-01-01",
    title: "Invoice issue",
    args,
  });
  save.mockClear().mockResolvedValue({ data: {}, error: null });
  expect(await syncInspections("user", "shop")).toBe(1);
  expect(save).toHaveBeenCalledWith("operations_action_idempotent", {
    p_request_id: requestId,
    p_action: "invoice",
    p_order: "order-1",
    p_data: args.data,
  });
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

it("discards only the reviewed outbox revision", async () => {
  installStore();
  await queueInspection(findingJob());
  const [reviewed] = await pendingInspections("user", "shop");
  await queueInspection({ ...findingJob(), title: "Updated finding" });
  expect(await discardInspection(reviewed!)).toBe(false);
  const [updated] = await pendingInspections("user", "shop");
  expect(updated?.title).toBe("Updated finding");
  expect(await discardInspection(updated!)).toBe(true);
  expect(await pendingInspections("user", "shop")).toEqual([]);
});

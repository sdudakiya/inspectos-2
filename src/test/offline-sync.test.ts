import { it, expect, vi, afterEach } from "vitest";
import {
  pendingInspections,
  queueInspection,
  syncInspections,
  type OfflineJob,
} from "@/lib/offline-inspections";
const save = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (name: string) => (name === "current_shop_id" ? { data: "shop" } : save()),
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

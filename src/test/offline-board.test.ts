import { afterEach, expect, it, vi } from "vitest";
import {
  readOfflineBoardSnapshot,
  saveOfflineBoardSnapshot,
  type OfflineBoardSnapshot,
} from "@/lib/offline-board";

function installIndexedDb(afterReadTransaction?: () => void) {
  const rows = new Map<string, OfflineBoardSnapshot>();
  let storeCreated = false;
  const database = {
    close: vi.fn(),
    objectStoreNames: { contains: () => storeCreated },
    createObjectStore: () => {
      storeCreated = true;
    },
    transaction: () => {
      const tx = {
        oncomplete: (() => {}) as () => void,
        onerror: (() => {}) as () => void,
        onabort: (() => {}) as () => void,
        objectStore: () => ({
          put: (value: OfflineBoardSnapshot & { key: string }) => {
            rows.set(value.key, value);
            queueMicrotask(() => tx.oncomplete());
          },
          delete: (key: string) => {
            rows.delete(key);
            queueMicrotask(() => tx.oncomplete());
          },
          get: (key: string) => {
            const request = {
              result: rows.get(key),
              onsuccess: (() => {}) as () => void,
              onerror: (() => {}) as () => void,
            };
            queueMicrotask(() => {
              request.onsuccess();
              tx.oncomplete();
              afterReadTransaction?.();
            });
            return request;
          },
        }),
      };
      return tx;
    },
  };
  vi.stubGlobal("indexedDB", {
    open: () => {
      const request = {
        result: database,
        onupgradeneeded: (() => {}) as (() => void) | null,
        onsuccess: (() => {}) as () => void,
        onerror: (() => {}) as () => void,
      };
      queueMicrotask(() => {
        if (!storeCreated) request.onupgradeneeded?.();
        request.onsuccess();
      });
      return request;
    },
  });
  return rows;
}

afterEach(() => vi.unstubAllGlobals());

function snapshot(overrides: Partial<OfflineBoardSnapshot> = {}): OfflineBoardSnapshot {
  return {
    userId: "user-a",
    shopId: "shop-a",
    shopName: "West Workshop",
    fetchedAt: 1_800_000_000_000,
    orders: [
      {
        id: "order-a",
        roNumber: "RO-1001",
        customerName: "Sam Lee",
        vehicle: "2024 Meridian",
        status: "Inspection",
        updatedAt: null,
      },
    ],
    ...overrides,
  };
}

it("restores a recent board snapshot only for the same user and shop", async () => {
  installIndexedDb();
  const data = snapshot();
  await saveOfflineBoardSnapshot(data);

  await expect(readOfflineBoardSnapshot("user-a", "shop-a", data.fetchedAt + 1)).resolves.toEqual(
    data,
  );
  await expect(
    readOfflineBoardSnapshot("user-b", "shop-a", data.fetchedAt + 1),
  ).resolves.toBeNull();
  await expect(
    readOfflineBoardSnapshot("user-a", "shop-b", data.fetchedAt + 1),
  ).resolves.toBeNull();
});

it("rejects and deletes expired or future board snapshots", async () => {
  const rows = installIndexedDb();
  const data = snapshot();
  await saveOfflineBoardSnapshot(data);

  await expect(
    readOfflineBoardSnapshot("user-a", "shop-a", data.fetchedAt + 86_400_001),
  ).resolves.toBeNull();
  expect(rows.has(JSON.stringify([data.userId, data.shopId]))).toBe(false);
  await saveOfflineBoardSnapshot(data);
  await expect(
    readOfflineBoardSnapshot("user-a", "shop-a", data.fetchedAt - 60_001),
  ).resolves.toBeNull();
});

it("rejects a corrupted stored snapshot instead of exposing it to the recovery view", async () => {
  const rows = installIndexedDb();
  const data = snapshot();
  rows.set(JSON.stringify([data.userId, data.shopId]), {
    ...data,
    orders: [{ id: "order-a", customerName: { unexpected: true } }],
  } as unknown as OfflineBoardSnapshot);

  await expect(
    readOfflineBoardSnapshot(data.userId, data.shopId, data.fetchedAt),
  ).resolves.toBeNull();
  expect(rows.has(JSON.stringify([data.userId, data.shopId]))).toBe(false);
});

it("preserves a refresh committed immediately after an expired snapshot is inspected", async () => {
  const stale = snapshot();
  const fresh = snapshot({ fetchedAt: stale.fetchedAt + 86_400_001 });
  const key = JSON.stringify([fresh.userId, fresh.shopId]);
  const rows = installIndexedDb(() => rows.set(key, { ...fresh, key } as OfflineBoardSnapshot));
  await saveOfflineBoardSnapshot(stale);
  expect(await readOfflineBoardSnapshot(fresh.userId, fresh.shopId, fresh.fetchedAt)).toBeNull();
  expect(rows.get(key)?.fetchedAt).toBe(fresh.fetchedAt);
});

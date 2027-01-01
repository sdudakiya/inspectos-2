export type OfflineBoardOrder = {
  id: string;
  roNumber: string;
  customerName: string;
  vehicle: string;
  status: string;
  updatedAt: string | null;
};

export type OfflineBoardSnapshot = {
  userId: string;
  shopId: string;
  shopName: string;
  fetchedAt: number;
  orders: OfflineBoardOrder[];
};

const databaseName = "claritauto-offline-board";
const storeName = "snapshots";
const maxAgeMs = 24 * 60 * 60 * 1000;

function snapshotKey(userId: string, shopId: string) {
  return JSON.stringify([userId, shopId]);
}

function isBoundedText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

function isOfflineBoardOrder(value: unknown): value is OfflineBoardOrder {
  if (!value || typeof value !== "object") return false;
  const order = value as Record<string, unknown>;
  return (
    isBoundedText(order.id, 100) &&
    isBoundedText(order.roNumber, 100) &&
    isBoundedText(order.customerName, 200) &&
    isBoundedText(order.vehicle, 200) &&
    isBoundedText(order.status, 100) &&
    (order.updatedAt === null || isBoundedText(order.updatedAt, 100))
  );
}

function isOfflineBoardSnapshot(value: unknown): value is OfflineBoardSnapshot & { key: string } {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Record<string, unknown>;
  return (
    isBoundedText(snapshot.key, 500) &&
    isBoundedText(snapshot.userId, 100) &&
    isBoundedText(snapshot.shopId, 100) &&
    isBoundedText(snapshot.shopName, 200) &&
    typeof snapshot.fetchedAt === "number" &&
    Array.isArray(snapshot.orders) &&
    snapshot.orders.length <= 100 &&
    snapshot.orders.every(isOfflineBoardOrder)
  );
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName))
        request.result.createObjectStore(storeName, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Offline board storage is blocked."));
  });
}

export async function saveOfflineBoardSnapshot(snapshot: OfflineBoardSnapshot): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put({
        ...snapshot,
        key: snapshotKey(snapshot.userId, snapshot.shopId),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function readOfflineBoardSnapshot(
  userId: string,
  shopId: string,
  now = Date.now(),
): Promise<OfflineBoardSnapshot | null> {
  const db = await database();
  const key = snapshotKey(userId, shopId);
  try {
    const stored = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const request = tx.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    if (
      !isOfflineBoardSnapshot(stored) ||
      stored.key !== snapshotKey(userId, shopId) ||
      stored.userId !== userId ||
      stored.shopId !== shopId ||
      !Number.isFinite(stored.fetchedAt) ||
      stored.fetchedAt > now + 60_000 ||
      now - stored.fetchedAt > maxAgeMs
    ) {
      if (stored !== undefined) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, "readwrite");
          tx.objectStore(storeName).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      }
      return null;
    }
    const { key: _key, ...value } = stored;
    return value;
  } finally {
    db.close();
  }
}

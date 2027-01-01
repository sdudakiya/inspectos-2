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
  try {
    const snapshot = await new Promise<(OfflineBoardSnapshot & { key: string }) | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const request = tx.objectStore(storeName).get(snapshotKey(userId, shopId));
        request.onsuccess = () =>
          resolve(request.result as (OfflineBoardSnapshot & { key: string }) | undefined);
        request.onerror = () => reject(request.error);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      },
    );
    if (
      !snapshot ||
      snapshot.userId !== userId ||
      snapshot.shopId !== shopId ||
      !Number.isFinite(snapshot.fetchedAt) ||
      snapshot.fetchedAt > now + 60_000 ||
      now - snapshot.fetchedAt > maxAgeMs
    )
      return null;
    const { key: _key, ...value } = snapshot;
    return value;
  } finally {
    db.close();
  }
}

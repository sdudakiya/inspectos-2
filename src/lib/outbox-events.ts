const eventName = "inspection-outbox";

export function notifyOutboxChange() {
  window.dispatchEvent(new Event(eventName));
  try {
    // A fresh marker triggers a storage event in other tabs without copying job data.
    localStorage.setItem(eventName, crypto.randomUUID());
  } catch {
    // Device storage restrictions can disable cross-tab notifications.
  }
}

export function subscribeOutbox(refresh: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === eventName) refresh();
  };
  window.addEventListener(eventName, refresh);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(eventName, refresh);
    window.removeEventListener("storage", onStorage);
  };
}

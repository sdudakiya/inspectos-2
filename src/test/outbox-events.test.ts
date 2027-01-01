import { expect, it, vi } from "vitest";
import { notifyOutboxChange, subscribeOutbox } from "@/lib/outbox-events";

it("refreshes on local writes and remote outbox markers until unsubscribed", () => {
  const refresh = vi.fn();
  const unsubscribe = subscribeOutbox(refresh);
  try {
    notifyOutboxChange();
    expect(refresh).toHaveBeenCalledTimes(1);
    const marker = localStorage.getItem("inspection-outbox");
    notifyOutboxChange();
    expect(localStorage.getItem("inspection-outbox")).not.toBe(marker);
    window.dispatchEvent(new StorageEvent("storage", { key: "unrelated" }));
    expect(refresh).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new StorageEvent("storage", { key: "inspection-outbox" }));
    expect(refresh).toHaveBeenCalledTimes(3);
  } finally {
    unsubscribe();
    localStorage.removeItem("inspection-outbox");
  }
  window.dispatchEvent(new StorageEvent("storage", { key: "inspection-outbox" }));
  expect(refresh).toHaveBeenCalledTimes(3);
});

import { notifyOutboxChange } from "./outbox-events";
import { scope } from "./workspace";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { parseAppError } from "./errors";
type SaveArgs = Database["public"]["Functions"]["save_dvi_item"]["Args"];
export type OfflineCheckinArgs = {
  customer: {
    id?: string;
    firstName?: string;
    lastName?: string;
    phoneMobile?: string;
    email?: string;
    whatsappOptIn?: boolean;
  };
  vehicle: {
    id?: string;
    year?: number;
    make?: string;
    model?: string;
    vin?: string;
    licensePlate?: string;
    odometerIn?: number;
  };
  concern?: string;
  keytag?: string;
  waitType?: "waiting" | "dropoff" | "shuttle" | "loaner" | "tow";
  etaMinutes?: number;
  etaDueAt?: string;
  appointmentId?: string;
};
export type OfflineTransitionArgs = Omit<
  Database["public"]["Functions"]["transition_order_idempotent"]["Args"],
  "p_request_id"
>;
export type OfflineAppointmentArgs = {
  title: string;
  phone: string;
  kind: "service" | "collection";
  startsAt: string;
  endsAt: string;
  promisedPickupAt: string | null;
  bayId: string | null;
  customerId?: string;
  vehicleId?: string;
  note?: string;
};
type Common = {
  id: string;
  userId: string;
  shopId: string;
  title: string;
  createdAt: string;
  revision?: string;
  requestId?: string;
  error?: string;
};
export type OfflineJob = Common &
  (
    | { kind: "finding"; args: SaveArgs }
    | { kind: "photo"; itemId: string; dviId: string; image: Blob; original: File }
    | { kind: "checkin"; requestId: string; args: OfflineCheckinArgs }
    | { kind: "transition"; requestId: string; args: OfflineTransitionArgs }
    | {
        kind: "appointment";
        requestId: string;
        orderId?: string;
        args: OfflineAppointmentArgs;
      }
    | {
        kind: "appointment_action";
        requestId: string;
        appointmentId: string;
        action: "appointment" | "appointment_state";
        data: Record<string, unknown>;
      }
    | {
        kind: "stock";
        requestId: string;
        args: { sku: string; title: string; quantity: number; note: string };
      }
    | {
        kind: "work_action";
        requestId: string;
        args: {
          action:
            | "task"
            | "clock_start"
            | "clock_stop"
            | "part_create"
            | "part_update"
            | "invoice"
            | "payment"
            | "refund"
            | "invoice_void"
            | "payment_failed";
          orderId: string;
          data: Record<string, unknown>;
        };
      }
  );
export type OfflineStorageDurability = "persistent" | "best-effort";
async function requestPersistentStorage(): Promise<OfflineStorageDurability> {
  if (!navigator.storage?.persist) return "best-effort";
  try {
    if (navigator.storage.persisted && (await navigator.storage.persisted())) return "persistent";
    return (await navigator.storage.persist()) ? "persistent" : "best-effort";
  } catch {
    return "best-effort";
  }
}
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("claritauto-inspection-outbox", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("jobs", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transaction<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("jobs", mode);
      const request = fn(tx.objectStore("jobs"));
      let result: T;
      request.onsuccess = () => {
        result = request.result;
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function pendingInspections(userId: string, shopId: string) {
  return ((await transaction("readonly", (store) => store.getAll())) as OfflineJob[])
    .filter((job) => job.userId === userId && job.shopId === shopId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export async function pendingForUser(userId: string) {
  return ((await transaction("readonly", (store) => store.getAll())) as OfflineJob[])
    .filter((job) => job.userId === userId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export async function queueInspection(job: OfflineJob): Promise<OfflineStorageDurability> {
  if (scope?.visit) throw new Error("Support Mode requires an online connection.");
  const durability = await requestPersistentStorage();
  await transaction("readwrite", (store) => store.put({ ...job, revision: crypto.randomUUID() }));
  notifyOutboxChange();
  return durability;
}
export function discardInspection(job: OfflineJob) {
  return settleJob(job);
}
// Compare and mutate in the same transaction so a later edit survives the network wait.
async function settleJob(job: OfflineJob, error?: string) {
  let applied = false;
  await transaction("readwrite", (store) => {
    const read = store.get(job.id);
    read.addEventListener("success", () => {
      const current: OfflineJob | undefined = read.result;
      if (
        !current ||
        current.userId !== job.userId ||
        current.shopId !== job.shopId ||
        current.revision !== job.revision
      )
        return;
      applied = true;
      if (error === undefined) store.delete(job.id);
      else store.put({ ...current, error });
    });
    return read;
  });
  notifyOutboxChange();
  return applied;
}
async function uploadQueuedPhoto(job: Extract<OfflineJob, { kind: "photo" }>) {
  // Stable object keys plus metadata reconciliation make retrying uncertain
  // network responses safe without replacing published evidence.
  const base = `${job.shopId}/dvi/${job.dviId}/${job.itemId}/${job.id}`;
  const key = `${base}-queued.${job.image.type === "image/png" ? "png" : "jpg"}`;
  const originalKey = `${base}-original.${job.original.type.split("/")[1]}`;
  const { data: recorded, error: readError } = await supabase
    .from("dvi_media")
    .select("id")
    .eq("storage_key", key)
    .maybeSingle();
  if (readError) throw readError;
  if (recorded) return;
  const { data: inspection, error: inspectionError } = await supabase
    .from("dvi_inspections")
    .select("sent_at")
    .eq("id", job.dviId)
    .single();
  if (inspectionError) throw inspectionError;
  if (inspection.sent_at)
    throw new Error(
      "This estimate has been published. Keep this photo or discard the queued upload.",
    );
  for (const [path, blob] of [
    [key, job.image],
    [originalKey, job.original],
  ] as const) {
    const { error } = await supabase.storage
      .from("dvi-media")
      .upload(path, blob, { contentType: blob.type, upsert: false });
    if (error && !("statusCode" in error && String(error.statusCode) === "409")) throw error;
  }
  const { error } = await supabase.from("dvi_media").insert({
    shop_id: job.shopId,
    dvi_item_id: job.itemId,
    storage_key: key,
    original_storage_key: originalKey,
    content_type: job.image.type,
    byte_size: job.image.size,
  });
  if (error) throw error;
}
export async function syncInspections(
  userId: string,
  shopId: string,
  automatic = false,
  onCheckin?: (job: Extract<OfflineJob, { kind: "checkin" }>, orderId: string) => void,
) {
  const sync = () => syncPendingJobs(userId, shopId, automatic, onCheckin);
  return navigator.locks
    ? navigator.locks.request(JSON.stringify(["inspection-outbox", userId, shopId]), sync)
    : sync();
}

async function syncPendingJobs(
  userId: string,
  shopId: string,
  automatic: boolean,
  onCheckin?: (job: Extract<OfflineJob, { kind: "checkin" }>, orderId: string) => void,
) {
  const { data: shop, error: shopError } = await supabase.rpc("current_shop_id");
  const { data: identity } = await supabase.auth.getUser();
  if (shopError || shop !== shopId || identity.user?.id !== userId)
    throw new Error("Sign in to the same shop account before syncing these inspections.");
  let saved = 0;
  for (const job of await pendingInspections(userId, shopId)) {
    if (automatic && job.error) continue;
    try {
      if (job.kind === "finding") {
        // An uncertain previous save is a success only when all values match.
        if (job.args.p_item) {
          const { data: current, error } = await supabase
            .from("dvi_items")
            .select("category,title,condition,technician_notes,estimated_cost")
            .eq("id", job.args.p_item)
            .single();
          if (error) throw error;
          if (
            current.category === job.args.p_category &&
            current.title === job.args.p_title &&
            current.condition === job.args.p_condition &&
            (current.technician_notes ?? "") === (job.args.p_notes ?? "").trim() &&
            current.estimated_cost === job.args.p_cost
          ) {
            await settleJob(job);
            saved++;
            continue;
          }
        }
        const a = job.args;
        const { error } =
          !a.p_item && job.requestId
            ? await supabase.rpc("create_dvi_finding", {
                p_request_id: job.requestId,
                p_dvi: a.p_dvi,
                p_category: a.p_category,
                p_title: a.p_title,
                p_cost: a.p_cost,
                p_condition: a.p_condition,
                p_notes: a.p_notes,
              })
            : await supabase.rpc("save_dvi_item", a);
        if (error) {
          // Outbox entries created before receipt support can only be reconciled by content.
          if (a.p_item || job.requestId || error.message !== "STALE_VERSION") throw error;
          const { data: prior, error: readError } = await supabase
            .from("dvi_items")
            .select("condition,technician_notes,estimated_cost")
            .eq("shop_id", shopId)
            .eq("dvi_id", a.p_dvi)
            .eq("category", a.p_category.trim())
            .eq("title", a.p_title.trim())
            .maybeSingle();
          if (
            readError ||
            !prior ||
            prior.condition !== a.p_condition ||
            (prior.technician_notes ?? "") !== (a.p_notes ?? "").trim() ||
            prior.estimated_cost !== a.p_cost
          )
            throw error;
        }
      } else if (job.kind === "photo") await uploadQueuedPhoto(job);
      else if (job.kind === "transition") {
        const { error } = await supabase.rpc("transition_order_idempotent", {
          p_request_id: job.requestId,
          ...job.args,
        });
        if (error) throw error;
      } else if (job.kind === "checkin") {
        const { data, error } = await supabase.rpc("checkin_order_idempotent", {
          p_request_id: job.requestId,
          p_data: job.args,
        });
        if (error) throw error;
        onCheckin?.(job, data);
      } else if (job.kind === "appointment") {
        const { error } = await supabase.rpc("book_appointment", {
          p_request_id: job.requestId,
          p_data: job.args,
          p_order: job.orderId,
        });
        if (error) throw error;
      } else if (job.kind === "appointment_action") {
        const { error } = await supabase.rpc("appointment_action_idempotent", {
          p_request_id: job.requestId,
          p_appointment: job.appointmentId,
          p_action: job.action,
          p_data:
            job.data as Database["public"]["Functions"]["appointment_action_idempotent"]["Args"]["p_data"],
        });
        if (error) throw error;
      } else if (job.kind === "stock") {
        const { error } = await supabase.rpc("adjust_stock_idempotent", {
          p_request_id: job.requestId,
          p_data: job.args,
        });
        if (error) throw error;
      } else if (job.args.action === "payment_failed") {
        const data = job.args.data;
        const { error } = await supabase.rpc("record_failed_payment_attempt", {
          p_order: job.args.orderId,
          p_invoice: String(data.invoiceId ?? ""),
          p_request_id: job.requestId,
          p_amount_cents: Number(data.amountCents ?? 0),
          p_method: String(data.method ?? ""),
          p_reference: String(data.reference ?? ""),
          p_reason: String(data.reason ?? ""),
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.rpc("operations_action_idempotent", {
          p_request_id: job.requestId,
          p_action: job.args.action,
          p_order: job.args.orderId,
          p_data: job.args
            .data as Database["public"]["Functions"]["operations_action_idempotent"]["Args"]["p_data"],
        });
        if (error) throw error;
      }
      await settleJob(job);
      saved++;
    } catch (error) {
      await settleJob(job, parseAppError(error).message);
    }
  }
  return saved;
}

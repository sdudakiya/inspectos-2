import { scope } from "@/lib/workspace";
import { queueInspection, type OfflineJob } from "@/lib/offline-inspections";
import { useAuth } from "@/lib/auth-context";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PhotoMarkupDialog } from "./PhotoMarkupDialog";
import { dviQuery } from "@/lib/shop-data";
import { parseAppError } from "@/lib/errors";
import { cn } from "@/lib/utils";
type Condition = "green" | "yellow" | "red";
const COND = {
  green: { label: "Good", cls: "bg-success text-success-foreground" },
  yellow: { label: "Soon", cls: "bg-warning text-warning-foreground" },
  red: { label: "Now", cls: "bg-destructive text-destructive-foreground" },
};
async function compressImage(file: Blob, maxSide = 1600, quality = 0.8): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return await new Promise((res, rej) =>
    canvas.toBlob(
      (b) => (b ? res(b) : rej(new Error("Compression failed"))),
      "image/jpeg",
      quality,
    ),
  );
}

type Item = NonNullable<
  Awaited<ReturnType<NonNullable<ReturnType<typeof dviQuery>["queryFn"]>>>
>["items"][number];

export function InspectionItem({
  guided = false,
  dviId,
  shopId,
  category,
  title,
  item,
  queued,
  locked,
  onSaved,
  onArchived,
  onPendingChange,
}: {
  guided?: boolean;
  dviId: string;
  shopId: string;
  category: string;
  title: string;
  item?: Item;
  queued?: Extract<OfflineJob, { kind: "finding" }>;
  locked: boolean;
  onSaved: () => void;
  onArchived?: () => void;
  onPendingChange: (key: string, pending: boolean) => void;
}) {
  const { me } = useAuth();
  const [draftCondition, setDraftCondition] = useState<Condition>();
  const [notes, setNotes] = useState(item?.technician_notes ?? "");
  const [cost, setCost] = useState(item?.estimated_cost != null ? String(item.estimated_cost) : "");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error" | "conflict">("saved");
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [retryPhoto, setRetryPhoto] = useState<{ image: Blob; original: File } | null>(null);
  const [pending, setPending] = useState<File | null>(null);
  const [localRequest] = useState(() => crypto.randomUUID());
  const requestId = queued?.requestId ?? localRequest;
  const local = queued?.args;
  const dirtyRef = useRef(false);
  const editVersion = useRef(item?.updated_at);
  dirtyRef.current = dirty;
  const pendingKey = `${dviId}:${category}:${title}`;
  useEffect(() => {
    onPendingChange(
      pendingKey,
      dirty || !!pending || uploading || saveState === "saving" || !!retryPhoto,
    );
    return () => onPendingChange(pendingKey, false);
  }, [pendingKey, pending, dirty, uploading, saveState, retryPhoto, onPendingChange]);
  const [photos, setPhotos] = useState<Record<string, string>>({});

  useEffect(() => {
    if (dirtyRef.current) return;
    editVersion.current = local?.p_expected_updated_at ?? item?.updated_at;
    setDraftCondition(local?.p_condition as Condition | undefined);
    setNotes(local ? (local.p_notes ?? "") : (item?.technician_notes ?? ""));
    const estimate = local ? local.p_cost : item?.estimated_cost;
    setCost(estimate != null ? String(estimate) : "");
  }, [local, item?.id, item?.technician_notes, item?.estimated_cost, item?.updated_at]);

  useEffect(() => {
    let active = true;
    const media = item?.dvi_media ?? [];
    async function sign() {
      if (!media.length) {
        setPhotos({});
        return;
      }
      const { data, error } = await supabase.storage.from("dvi-media").createSignedUrls(
        media.map((m) => m.storage_key),
        scope?.visit ? 30 : 3600,
      );
      if (!active) return;
      if (error) {
        setPhotos(Object.fromEntries(media.map((m) => [m.id, ""])));
        toast.error("Photos could not be loaded. Try refreshing.");
        return;
      }
      setPhotos(
        Object.fromEntries(media.map((m, index) => [m.id, data?.[index]?.signedUrl || ""])),
      );
    }
    void sign();
    const timer = window.setInterval(() => void sign(), 45 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [item?.dvi_media]);

  async function save(patch: { condition?: Condition }, forceOffline = false) {
    if (locked) return;
    const condition =
      patch.condition ?? draftCondition ?? (item?.condition as Condition | undefined);
    if (!condition) return toast.message("Pick a condition first");
    if (cost && (!/^\d+(\.\d{1,2})?$/.test(cost) || Number(cost) > 99999999.99))
      return toast.error("Enter a valid non-negative price with up to two decimal places");
    if (patch.condition) {
      setDraftCondition(condition);
      setDirty(true);
      dirtyRef.current = true;
      if (condition === "green") setCost("");
    }
    const finding = {
      p_dvi: dviId,
      p_category: category,
      p_title: title,
      p_condition: condition,
      p_notes: notes,
      p_cost: condition !== "green" && cost ? Number(cost) : (null as unknown as number),
    };
    const update = { ...finding, p_item: item?.id, p_expected_updated_at: editVersion.current };
    if (!navigator.onLine || forceOffline || queued) {
      if (!me?.userId) return toast.error("Sign in before queuing edits");
      try {
        const durability = await queueInspection({
          id:
            queued?.id ??
            `finding:${me.userId}:${shopId}:${dviId}:${item?.id ?? `${category}:${title}`}`,
          kind: "finding",
          userId: me.userId,
          shopId,
          title,
          createdAt: new Date().toISOString(),
          args: update,
          requestId: item ? undefined : requestId,
        });
        dirtyRef.current = false;
        setDirty(false);
        setSaveState("saved");
        toast.message("Inspection edit queued on this device", {
          description:
            durability === "persistent"
              ? "Persistent browser storage is enabled. Sync when connected."
              : "Browser storage is best effort. Reconnect and sync soon to avoid losing this edit.",
        });
      } catch {
        toast.error("Could not save to this device. Keep this page open and retry.");
      }
      return;
    }
    setSaveState("saving");
    const { error } = await (
      item
        ? supabase.rpc("save_dvi_item", update)
        : supabase.rpc("create_dvi_finding", { ...finding, p_request_id: requestId })
    ).then(
      (result) => result,
      () => ({
        error: { message: "Connection lost. Retry or save on this device.", details: null },
      }),
    );
    if (error) {
      if (error.message === "ORDER_ARCHIVED") onArchived?.();
      setSaveState(error.message === "STALE_VERSION" ? "conflict" : "error");
      toast.error(error.details ?? parseAppError(error).message);
      onSaved();
      return;
    }
    dirtyRef.current = false;
    setDirty(false);
    setSaveState("saved");
    onSaved();
  }

  async function upload(image: Blob, original: File) {
    setPending(null);
    if (locked || !item || uploading) return;
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(original.type) ||
      original.size > 20 * 1024 * 1024
    )
      return toast.error("Choose a JPEG, PNG or WebP photo up to 20 MB");
    if (!navigator.onLine) {
      if (!me?.userId) return toast.error("Sign in before queuing photos");
      try {
        const durability = await queueInspection({
          id: crypto.randomUUID(),
          kind: "photo",
          userId: me.userId,
          shopId,
          title,
          createdAt: new Date().toISOString(),
          itemId: item.id,
          dviId,
          image,
          original,
        });
        toast.message("Photo queued on this device", {
          description:
            durability === "persistent"
              ? "Persistent browser storage is enabled. Sync when connected."
              : "Browser storage is best effort. Reconnect and sync soon to avoid losing this photo.",
        });
      } catch {
        setRetryPhoto({ image, original });
        toast.error("Could not store this photo on the device. Keep this page open and retry.");
      }
      return;
    }
    setUploading(true);
    setRetryPhoto(null);
    const uploaded: string[] = [];
    let metadataKey: string | undefined;
    try {
      const blob = await compressImage(image);
      const base = `${shopId}/dvi/${dviId}/${item.id}/${crypto.randomUUID()}`;
      const originalKey = `${base}-original.${original.type.split("/")[1]}`;
      const key = `${base}.jpg`;
      for (const [path, body, contentType] of [
        [originalKey, original, original.type],
        [key, blob, "image/jpeg"],
      ] as const) {
        const { error } = await supabase.storage
          .from("dvi-media")
          .upload(path, body, { contentType, upsert: false });
        if (error) throw error;
        uploaded.push(path);
      }
      metadataKey = key;
      const { error } = await supabase.from("dvi_media").insert({
        shop_id: shopId,
        dvi_item_id: item.id,
        storage_key: key,
        original_storage_key: originalKey,
        content_type: "image/jpeg",
        byte_size: blob.size,
      });
      if (error) throw error;
      onSaved();
    } catch (error) {
      if (parseAppError(error).code === "ORDER_ARCHIVED") onArchived?.();
      if (metadataKey) {
        const { data: recorded, error: checkError } = await supabase
          .from("dvi_media")
          .select("id")
          .eq("storage_key", metadataKey)
          .eq("dvi_item_id", item.id)
          .maybeSingle();
        if (recorded) {
          onSaved();
          return;
        }
        if (checkError) {
          toast.error(
            "Upload status is uncertain. Refresh the inspection before adding this photo again. Files were retained to protect evidence.",
          );
          onSaved();
          return;
        }
      }
      if (uploaded.length) {
        const { error: cleanup } = await supabase.storage.from("dvi-media").remove(uploaded);
        if (cleanup)
          toast.error(
            "Upload failed and temporary files could not be cleaned up. Contact the shop administrator.",
          );
      }
      setRetryPhoto({ image, original });
      toast.error((error as Error).message);
    } finally {
      setUploading(false);
    }
  }

  const cond = draftCondition ?? (item?.condition as Condition | undefined);
  return (
    <div
      className={cn(
        "inspection-item rounded-xl border bg-card p-4 shadow-raised",
        cond === "red" && "border-destructive/50",
        cond === "yellow" && "border-warning/50",
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="basis-48 grow font-semibold">{title}</span>
        <div className="flex flex-wrap gap-1">
          {(Object.keys(COND) as Condition[]).map((c) => (
            <button
              key={c}
              aria-pressed={cond === c}
              disabled={locked || saveState === "saving" || saveState === "conflict"}
              onClick={() => save({ condition: c })}
              className={cn(
                "min-h-11 rounded-md px-3 py-2 text-sm font-semibold transition-opacity",
                cond === c ? COND[c].cls : "bg-secondary text-secondary-foreground hover:bg-accent",
              )}
            >
              {guided
                ? {
                    green: "Good condition",
                    yellow: "Service recommended soon",
                    red: "Needs attention now",
                  }[c]
                : COND[c].label}
            </button>
          ))}
        </div>
      </div>
      {(item || cond) && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
          <Textarea
            rows={1}
            aria-label={title + " · Notes for the customer"}
            placeholder="Notes for the customer"
            value={notes}
            disabled={locked || saveState === "saving"}
            onChange={(e) => {
              setNotes(e.target.value);
              setDirty(true);
            }}
          />
          <Input
            inputMode="decimal"
            aria-label={title + " · Estimated price"}
            placeholder="Estimated price"
            value={cond === "green" ? "" : cost}
            disabled={cond === "green" || locked || saveState === "saving"}
            onChange={(e) => {
              setCost(e.target.value);
              setDirty(true);
            }}
          />
          {item ? (
            <>
              <label
                className={cn(
                  "inline-flex focus-within:ring-2 focus-within:ring-ring cursor-pointer items-center gap-1.5 rounded-md bg-secondary px-3 text-sm",
                  locked && "pointer-events-none opacity-50",
                )}
              >
                <Camera className="h-4 w-4" /> Photo
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={locked || uploading}
                  capture="environment"
                  className="sr-only"
                  onChange={(e) => {
                    const fl = e.target.files?.[0];
                    e.target.value = "";
                    if (fl) setPending(fl);
                  }}
                />
              </label>
              <PhotoMarkupDialog
                file={locked ? null : pending}
                onCancel={() => setPending(null)}
                onDone={(image) => {
                  if (pending) void upload(image, pending);
                }}
              />
            </>
          ) : (
            <small>Sync this finding to add photos.</small>
          )}
        </div>
      )}
      {(item || cond) && (!locked || dirty) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={locked || !dirty || saveState === "saving" || saveState === "conflict"}
            onClick={() => save({})}
          >
            {saveState === "saving"
              ? "Saving…"
              : saveState === "error"
                ? "Retry save"
                : "Save changes"}
          </Button>
          {!locked && saveState === "error" && dirty && (
            <Button size="sm" variant="secondary" onClick={() => save({}, true)}>
              Queue edit on this device
            </Button>
          )}
          <span role="status" className="text-xs text-muted-foreground">
            {saveState === "conflict"
              ? "This finding changed elsewhere. Your edits are still shown. Compare with the saved version before retrying."
              : dirty
                ? "Unsaved changes"
                : queued
                  ? "Queued on this device"
                  : "Saved"}
          </span>
          {dirty && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                editVersion.current = local?.p_expected_updated_at ?? item?.updated_at;
                dirtyRef.current = false;
                setDraftCondition(local?.p_condition as Condition | undefined);
                setNotes(local ? (local.p_notes ?? "") : (item?.technician_notes ?? ""));
                const estimate = local ? local.p_cost : item?.estimated_cost;
                setCost(estimate == null ? "" : String(estimate));
                setDirty(false);
                setSaveState("saved");
              }}
            >
              {queued ? "Restore queued edits" : item ? "Load saved version" : "Discard changes"}
            </Button>
          )}
          {item && !locked && saveState === "conflict" && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                editVersion.current = item.updated_at;
                setSaveState("error");
              }}
            >
              Keep my edits after review
            </Button>
          )}
        </div>
      )}
      {uploading && (
        <p role="status" className="mt-2 text-sm">
          Uploading original and annotated photo… Keep this tab open.
        </p>
      )}
      {retryPhoto && (
        <div role="alert" className="mt-2 flex items-center gap-2 text-sm">
          Photo was not saved.
          {!locked && (
            <>
              <Button size="sm" onClick={() => upload(retryPhoto.image, retryPhoto.original)}>
                Retry upload
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  if (!me?.userId || !item) return;
                  try {
                    await queueInspection({
                      id: crypto.randomUUID(),
                      kind: "photo",
                      userId: me.userId,
                      shopId,
                      title,
                      createdAt: new Date().toISOString(),
                      itemId: item.id,
                      dviId,
                      image: retryPhoto.image,
                      original: retryPhoto.original,
                    });
                    setRetryPhoto(null);
                    toast.success("Photo queued on this device");
                  } catch {
                    toast.error("Could not store the photo. Keep this page open and retry.");
                  }
                }}
              >
                Queue photo on this device
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => setRetryPhoto(null)}>
            Discard
          </Button>
        </div>
      )}
      {saveState === "conflict" && item && (
        <div className="mt-2 rounded border p-3 text-sm">
          <p>Currently saved notes: {item.technician_notes || "None"}</p>
          <p>Currently saved price: {item.estimated_cost ?? "Not set"}</p>
        </div>
      )}
      {item?.customer_approved != null && (
        <p className="mt-2 text-sm font-semibold">
          Customer {item.customer_approved ? "approved" : "declined"} this work
        </p>
      )}
      {!!item?.dvi_media?.length && (
        <div className="mt-2 flex flex-wrap gap-2">
          {item.dvi_media.map((m) =>
            photos[m.id] ? (
              <div key={m.id} className="group relative">
                <img
                  src={photos[m.id]}
                  onError={() => setPhotos((prev) => ({ ...prev, [m.id]: "" }))}
                  alt={title}
                  className="h-20 w-28 rounded object-cover"
                  loading="lazy"
                />
                {!locked && (
                  <button
                    className="absolute right-1 top-1 rounded bg-background/80 p-1 opacity-100"
                    aria-label="Remove photo"
                    onClick={async () => {
                      const { error } = await supabase.from("dvi_media").delete().eq("id", m.id);
                      if (error?.message === "ORDER_ARCHIVED") onArchived?.();
                      if (error) return toast.error(parseAppError(error).message);
                      const { error: cleanup } = await supabase.storage
                        .from("dvi-media")
                        .remove(
                          [m.storage_key, m.original_storage_key].filter(
                            (key): key is string => !!key,
                          ),
                        );
                      // Shared objects retained by earlier published versions cannot be removed.
                      if (cleanup && !cleanup.message.includes("INSPECTION_PUBLISHED"))
                        toast.error("Photo detached, but file cleanup failed.");
                      onSaved();
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ) : photos[m.id] === undefined ? (
              <span
                key={m.id}
                aria-label="Loading photo"
                className="load-shape h-20 w-28 rounded bg-muted"
              />
            ) : (
              <span
                key={m.id}
                className="grid h-20 w-28 place-items-center rounded bg-muted text-xs text-muted-foreground"
              >
                Photo unavailable
              </span>
            ),
          )}
        </div>
      )}
    </div>
  );
}

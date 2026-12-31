import { LoadingRows } from "@/components/ui/skeleton";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { useRuntime } from "@/lib/admin";
import { localInput, operationsQuery, cents, isMoneyAmount, type Row } from "@/lib/operations";
import { vendorsQuery, type BoardOrder } from "@/lib/shop-data";
import { Button } from "@/components/ui/button";
import { ActionButton, Field, Panel, inputClass } from "./ActionForm";
export function PartsPanel({
  order,
  onResumeRepairs,
}: {
  order: BoardOrder;
  onResumeRepairs?: () => void;
}) {
  const { me, can } = useAuth();
  const enabled = useRuntime().data?.features?.parts !== false;
  const parts = useQuery(operationsQuery("part_requests", me?.shop?.id, order.id!));
  const vendors = useQuery(vendorsQuery);
  const [title, setTitle] = useState("");
  const [sku, setSku] = useState("");
  const [quantity, setQuantity] = useState("1");
  const partsReceived =
    !parts.isError &&
    parts.data?.some((part) => part.state === "received") &&
    parts.data.every((part) => part.state === "received" || part.state === "cancelled");
  return (
    <Panel
      title="Parts requests"
      description={
        order.is_archived
          ? "Parts history for this archived order is read-only."
          : "Request, order, receive and return parts against this repair order."
      }
    >
      {parts.isError && (
        <p role="alert">
          Parts could not be loaded.{" "}
          <button className="underline" onClick={() => void parts.refetch()}>
            Retry
          </button>
        </p>
      )}
      {parts.isPending && <LoadingRows label="Loading parts" count={2} variant="row" />}
      {!parts.isError && !parts.isPending && !parts.data?.length && (
        <p className="text-sm text-muted-foreground">
          No parts requested.{" "}
          {enabled && !order.is_archived && can("ro.transition")
            ? "Add the first request below."
            : "Check the repair order for approved work."}
        </p>
      )}
      {parts.data?.map((part) => (
        <Part
          key={part.id}
          part={part}
          vendors={vendors.data ?? []}
          editable={!order.is_archived && can("parts.manage")}
        />
      ))}
      {onResumeRepairs && partsReceived && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
          <p className="flex-1 text-sm">
            Parts are received. Confirm the technician and bay before resuming repairs.
          </p>
          <Button onClick={onResumeRepairs}>Resume repairs</Button>
        </div>
      )}
      {!enabled && <p>New parts requests are disabled for this workshop.</p>}
      {enabled && !order.is_archived && can("ro.transition") && (
        <div className="grid gap-3 border-t pt-4 sm:grid-cols-3">
          <h3 className="col-span-full font-semibold">New request</h3>
          <Field label="Part description">
            <input
              className={inputClass}
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field label="Part number / SKU">
            <input
              className={inputClass}
              maxLength={100}
              value={sku}
              onChange={(e) => setSku(e.target.value)}
            />
          </Field>
          <Field label="Quantity">
            <input
              className={inputClass}
              type="number"
              min="0.01"
              step="0.01"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </Field>
          <ActionButton
            primary
            action="part_create"
            orderId={order.id}
            data={{ title, sku, quantity: Number(quantity) }}
            disabled={!title.trim() || Number(quantity) <= 0}
            onDone={() => {
              setTitle("");
              setSku("");
            }}
          >
            Request part
          </ActionButton>
        </div>
      )}
    </Panel>
  );
}
function Part({
  part,
  vendors,
  editable,
}: {
  part: Row<"part_requests">;
  vendors: { id: string; name: string }[];
  editable: boolean;
}) {
  const [vendorId, setVendor] = useState(part.vendor_id ?? "");
  const [editedEta, setEta] = useState<string>();
  const eta = editedEta ?? (part.eta ? localInput(new Date(part.eta)) : "");
  const [cost, setCost] = useState(
    part.unit_cost_cents == null ? "" : String(part.unit_cost_cents / 100),
  );
  const [note, setNote] = useState(part.note ?? "");
  const next: Record<string, string[]> = {
    requested: ["ordered", "cancelled"],
    ordered: ["received", "backordered", "cancelled"],
    backordered: ["received", "cancelled"],
    received: ["returned"],
  };
  const validCost = !cost || isMoneyAmount(cost);
  return (
    <article className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>
          {part.quantity} × {part.title}
        </strong>
        <span className="text-sm capitalize">{part.state}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {part.purchase_order && `${part.purchase_order} · `}
        {part.sku && `SKU ${part.sku} · `}
        {part.eta ? `Expected ${new Date(part.eta).toLocaleString()}` : "No delivery time recorded"}
      </p>
      {editable && next[part.state] && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Supplier">
              <select
                className={inputClass}
                value={vendorId}
                onChange={(e) => setVendor(e.target.value)}
              >
                <option value="">Choose supplier</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Expected delivery (your local time)">
              <input
                className={inputClass}
                type="datetime-local"
                value={eta}
                onChange={(e) => setEta(e.target.value)}
              />
            </Field>
            <Field label="Unit purchase cost">
              <input
                className={inputClass}
                inputMode="decimal"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Supplier / receiving note">
            <input
              className={inputClass}
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {next[part.state]?.map((state) => (
              <ActionButton
                key={state}
                action="part_update"
                orderId={part.repair_order_id}
                disabled={!validCost || (["ordered", "backordered"].includes(state) && !vendorId)}
                data={{
                  id: part.id,
                  state,
                  vendorId,
                  ...(editedEta === undefined
                    ? {}
                    : { eta: eta ? new Date(eta).toISOString() : null }),
                  unitCostCents: validCost && cost ? cents(cost) : null,
                  note,
                }}
              >
                {state === "received"
                  ? "Receive parts"
                  : state === "ordered"
                    ? "Place order"
                    : state === "returned"
                      ? "Record return"
                      : state === "cancelled"
                        ? "Cancel request"
                        : "Mark backordered"}
              </ActionButton>
            ))}
          </div>
        </>
      )}
    </article>
  );
}

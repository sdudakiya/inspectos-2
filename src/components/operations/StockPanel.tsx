import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery } from "@/lib/operations";
import { ActionButton, Field, Panel, inputClass } from "./ActionForm";
export function StockPanel() {
  const { me } = useAuth();
  const movements = useQuery(operationsQuery("stock_movements", me?.shop?.id));
  const [sku, setSku] = useState("");
  const [title, setTitle] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const stock = new Map<string, { title: string; quantity: number }>();
  for (const m of movements.data ?? []) {
    const item = stock.get(m.sku) ?? { title: m.title, quantity: 0 };
    item.quantity += Number(m.quantity);
    stock.set(m.sku, item);
  }
  return (
    <Panel
      title="Parts stock ledger"
      description="Receipts and supplier returns update stock for requests with a SKU. Record opening balances, issues to repairs and count corrections as adjustments. Negative balances flag missing stock movements."
    >
      {movements.isError && (
        <p role="alert">
          Stock could not be loaded. <button onClick={() => void movements.refetch()}>Retry</button>
        </p>
      )}
      {[...stock.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([code, item]) => (
          <div key={code} className="flex justify-between gap-3 border-t py-2 text-sm">
            <span>
              <strong>{code}</strong> · {item.title}
            </span>
            <span className={item.quantity < 0 ? "font-bold text-destructive" : "font-mono"}>
              {item.quantity} on hand
            </span>
          </div>
        ))}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="SKU">
          <input
            className={inputClass}
            value={sku}
            maxLength={100}
            onChange={(e) => setSku(e.target.value)}
          />
        </Field>
        <Field label="Part description">
          <input
            className={inputClass}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="Quantity change (+ received, − issued)">
          <input
            className={inputClass}
            type="number"
            step="0.01"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
        <Field label="Adjustment reason / repair reference">
          <input
            className={inputClass}
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
      <ActionButton
        action="stock_adjust"
        data={{ sku, title, quantity: Number(quantity), note }}
        disabled={
          !sku.trim() ||
          !title.trim() ||
          !Number.isFinite(Number(quantity)) ||
          Number(quantity) === 0 ||
          note.trim().length < 3
        }
        onDone={() => {
          setQuantity("");
          setNote("");
        }}
      >
        Record stock movement
      </ActionButton>
    </Panel>
  );
}

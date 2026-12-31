import { LoadingRows } from "@/components/ui/skeleton";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { ActionButton, Field, Panel, inputClass } from "./ActionForm";
export function StockPanel() {
  const { me } = useAuth();
  const [page, setPage] = useState(0);
  const movements = useQuery({
    queryKey: ["operations", "stock", me?.shop?.id, page],
    enabled: !!me?.shop?.id,
    refetchInterval: 30000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("stock_balances", { p_page: page });
      if (error) throw error;
      return data as unknown as {
        total: number;
        items: { sku: string; title: string; quantity: number }[];
      };
    },
  });
  const [sku, setSku] = useState("");
  const [title, setTitle] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const total = movements.data?.total ?? 0;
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
      {movements.isPending && <LoadingRows label="Loading balances" count={2} variant="row" />}
      {movements.isSuccess && !movements.data.items.length && (
        <p className="text-sm text-muted-foreground">
          {page
            ? "No more stock entries. Go back to previous SKUs."
            : "No stock recorded. Add an opening balance below."}
        </p>
      )}
      {movements.data?.items.map((item) => (
        <div key={item.sku} className="flex justify-between gap-3 border-t py-2 text-sm">
          <span>
            <strong>{item.sku}</strong> · {item.title}
          </span>
          <span className={item.quantity < 0 ? "font-bold text-destructive" : "font-mono"}>
            {item.quantity} on hand
          </span>
        </div>
      ))}
      {(page > 0 || total > 25) && (
        <div className="flex justify-between items-center">
          <button className="min-h-11" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous SKUs
          </button>
          <span>
            {page + 1} / {Math.max(1, Math.ceil(total / 25))}
          </span>
          <button
            className="min-h-11"
            disabled={(page + 1) * 25 >= total}
            onClick={() => setPage(page + 1)}
          >
            Next SKUs
          </button>
        </div>
      )}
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

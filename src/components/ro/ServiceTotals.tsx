import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth-context";
import { formatMoney } from "@/lib/locale";
import type { BoardOrder } from "@/lib/shop-data";
export function ServiceTotals({ order }: { order: BoardOrder }) {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const [performed, setPerformed] = useState("");
  const [invoiced, setInvoiced] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ["service-totals", order.id],
    enabled: can("reports.shop"),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("repair_orders")
        .select("performed_total_cents,invoiced_total_cents,totals_currency,row_version")
        .eq("id", order.id!)
        .eq("shop_id", order.shop_id!)
        .single();
      if (error) throw error;
      const { data: inspection, error: inspectionError } = await supabase
        .from("dvi_inspections")
        .select("currency_code")
        .eq("repair_order_id", order.id!)
        .not("sent_at", "is", null)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (inspectionError) throw inspectionError;
      return {
        ...data,
        entryCurrency: data.totals_currency ?? inspection?.currency_code ?? me?.shop?.currency_code,
      };
    },
  });
  const data = query.data;
  if (!can("reports.shop")) return null;
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h2 className="text-xl font-bold">Completed work and invoice amounts</h2>
      <p className="text-sm text-muted-foreground">
        Record actual totals separately from the customer's estimate approvals. Attach the invoice
        in Documents and explain any difference. Saving these amounts does not authorize additional
        work.
      </p>
      {data && (
        <p className="text-sm">
          Completed work:{" "}
          {data.performed_total_cents === null
            ? "Not recorded"
            : formatMoney(data.performed_total_cents, data.totals_currency, me?.shop?.locale)}{" "}
          · Invoice:{" "}
          {data.invoiced_total_cents === null
            ? "Not recorded"
            : formatMoney(data.invoiced_total_cents, data.totals_currency, me?.shop?.locale)}
        </p>
      )}
      {query.isError && (
        <p role="alert">
          Could not load recorded totals.{" "}
          <button className="text-primary" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      )}
      <p className="text-sm">
        Amount currency: {data?.entryCurrency ?? "Complete shop settings first"}
      </p>
      <label className="block text-sm">
        Completed work total
        <Input
          inputMode="decimal"
          value={performed}
          onChange={(e) => setPerformed(e.target.value)}
          placeholder="Leave blank to keep current amount"
        />
      </label>
      <label className="block text-sm">
        Invoice total
        <Input
          inputMode="decimal"
          value={invoiced}
          onChange={(e) => setInvoiced(e.target.value)}
          placeholder="Leave blank to keep current amount"
        />
      </label>
      <Textarea
        aria-label="Customer explanation for recorded totals"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={1000}
        placeholder="Explain the completed work or invoice. This appears on the customer page."
      />
      <Button
        disabled={busy || !data || (!performed && !invoiced) || note.trim().length < 3}
        onClick={async () => {
          if ([performed, invoiced].some((value) => value && !/^\d+(\.\d{1,2})?$/.test(value)))
            return toast.error("Use amounts with up to two decimal places");
          setBusy(true);
          const { error } = await supabase.rpc("record_service_totals", {
            p_order: order.id!,
            p_performed: (performed
              ? Math.round(Number(performed) * 100)
              : data!.performed_total_cents) as number,
            p_invoiced: (invoiced
              ? Math.round(Number(invoiced) * 100)
              : data!.invoiced_total_cents) as number,
            p_note: note,
            p_expected_version: data!.row_version,
          });
          setBusy(false);
          if (error) {
            toast.error(error.details ?? error.message);
            query.refetch();
          } else {
            setPerformed("");
            setInvoiced("");
            setNote("");
            qc.invalidateQueries({ queryKey: ["service-totals", order.id] });
            qc.invalidateQueries({ queryKey: ["service-updates", order.id] });
            qc.invalidateQueries({ queryKey: ["order", order.id] });
            toast.success("Totals recorded on the customer page");
          }
        }}
      >
        Record totals
      </Button>
    </section>
  );
}

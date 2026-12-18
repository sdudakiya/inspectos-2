import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import type { BoardOrder } from "./shop-data";
export function useServiceTotals(order: BoardOrder) {
  const { can, me } = useAuth();
  return useQuery({
    queryKey: ["service-totals", order.id, me?.shop?.currency_code],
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
}

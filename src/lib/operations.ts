import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import { parseAppError } from "./errors";

export async function operate(
  action: string,
  orderId?: string | null,
  data: Record<string, unknown> = {},
) {
  const { data: result, error } = await supabase.rpc("operations_action", {
    p_action: action,
    p_order: orderId ?? undefined,
    p_data: data as Json,
  });
  if (error) throw new Error(parseAppError(error).message);
  return result;
}
export type OperationsTable =
  | "work_tasks"
  | "labor_entries"
  | "part_requests"
  | "followups"
  | "appointments"
  | "service_conversations"
  | "invoices"
  | "payment_records"
  | "stock_movements"
  | "dvi_inspections";
export type Row<T extends OperationsTable> = Database["public"]["Tables"][T]["Row"];
export const operationsQuery = <T extends OperationsTable>(
  table: T,
  shopId?: string,
  orderId?: string,
) =>
  queryOptions({
    queryKey: ["operations", table, shopId, orderId],
    enabled: !!shopId,
    refetchInterval: 30_000,
    queryFn: async (): Promise<Row<T>[]> => {
      if (!shopId) return [];
      // Explicitly fetch all pages: no silent PostgREST row-limit truncation.
      const rows: Row<T>[] = [];
      for (let page = 0; ; page++) {
        let query = supabase
          .from(table)
          .select("*")
          .eq("shop_id" as never, shopId)
          .order("id" as never)
          .range(page * 500, page * 500 + 499);
        if (orderId && table !== "payment_records")
          query = query.eq("repair_order_id" as never, orderId);
        const { data, error } = await query;
        if (error) throw new Error(parseAppError(error).message);
        const batch = data as unknown as Row<T>[];
        rows.push(...batch);
        if (batch.length < 500) return rows;
      }
    },
  });
export type Branch = { id: string; name: string };
export const branchesQuery = queryOptions({
  queryKey: ["branches"],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("available_branches");
    if (error) throw new Error(parseAppError(error).message);
    return data as unknown as Branch[];
  },
});
export const taskStateLabel: Record<string, string> = {
  pending: "Ready",
  working: "In progress",
  blocked: "Blocked",
  done: "Completed",
  superseded: "Earlier estimate",
};
export function isMoneyAmount(value: string) {
  return /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 9999999.99;
}
export function cents(value: string) {
  if (!isMoneyAmount(value))
    throw new Error("Enter a non-negative amount with up to two decimal places");
  return Math.round(Number(value) * 100);
}
export function localInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

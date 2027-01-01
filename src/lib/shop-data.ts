import { scope } from "./workspace";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type T = Database["public"]["Tables"];
export type Status = T["status_pipelines"]["Row"];
export type Bay = T["bays"]["Row"];
export type Vendor = T["parts_vendors"]["Row"];
export type DviTemplate = T["dvi_templates"]["Row"];
export type BoardOrder = Database["public"]["Views"]["board_orders"]["Row"];
export type DviTemplateCategory = { name: string; items: string[] };
type NormalizeCategoriesOptions = { mergeByName?: boolean };

function normalizeItems(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        const maybeName = (item as { name?: unknown }).name;
        const maybeTitle = (item as { title?: unknown }).title;
        if (typeof maybeName === "string") return maybeName.trim();
        if (typeof maybeTitle === "string") return maybeTitle.trim();
      }
      return "";
    })
    .filter(Boolean);
}

function normalizeCategoryEntry(entry: unknown): DviTemplateCategory[] {
  if (!entry) return [];
  if (typeof entry === "string") {
    const name = entry.trim();
    return name ? [{ name, items: [] }] : [];
  }
  if (typeof entry !== "object") return [];

  const obj = entry as {
    name?: unknown;
    title?: unknown;
    category?: unknown;
    items?: unknown;
  };

  const explicitName =
    typeof obj.name === "string"
      ? obj.name.trim()
      : typeof obj.title === "string"
        ? obj.title.trim()
        : typeof obj.category === "string"
          ? obj.category.trim()
          : "";
  const explicitItems = normalizeItems(obj.items);
  const legacyItemTitle =
    typeof obj.category === "string" && typeof obj.title === "string"
      ? obj.title.trim()
      : typeof obj.category === "string" && typeof obj.name === "string"
        ? obj.name.trim()
        : "";
  const finalItems = explicitItems.length
    ? explicitItems
    : legacyItemTitle
      ? [legacyItemTitle]
      : [];
  if (explicitName) return [{ name: explicitName, items: finalItems }];

  // Legacy/object-map shape: { "Brakes": ["Pads", "Rotors"] }
  return Object.entries(entry as Record<string, unknown>)
    .map(([name, items]) => ({ name: name.trim(), items: normalizeItems(items) }))
    .filter((cat) => cat.name.length > 0);
}

export function normalizeDviCategories(
  raw: unknown,
  options: NormalizeCategoriesOptions = {},
): DviTemplateCategory[] {
  const { mergeByName = true } = options;
  const source = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const parsed = source.flatMap(normalizeCategoryEntry);
  if (!parsed.length) return [];

  if (!mergeByName) return parsed;

  // Keep category names distinct while merging duplicate names from mixed legacy payloads.
  const byName = new Map<string, string[]>();
  for (const cat of parsed) {
    if (!byName.has(cat.name)) byName.set(cat.name, []);
    const existing = byName.get(cat.name)!;
    for (const item of cat.items) {
      if (!existing.includes(item)) existing.push(item);
    }
  }

  return Array.from(byName.entries()).map(([name, items]) => ({ name, items }));
}

type Ok<Q> = Extract<Awaited<Q>, { error: null }> extends { data: infer D } ? D : never;
async function must<Q extends PromiseLike<{ data: unknown; error: unknown }>>(
  p: Q,
): Promise<Ok<Q>> {
  const { data, error } = await p;
  if (error) throw error;
  return data as Ok<Q>;
}

async function currentShopId(): Promise<string> {
  const shopId = await must(supabase.rpc("current_shop_id"));
  if (!shopId) throw new Error("This account is not assigned to an active shop.");
  return shopId;
}

export const statusesQuery = queryOptions({
  queryKey: ["statuses"],
  queryFn: async () => {
    const shopId = await currentShopId();
    return must(
      supabase.from("status_pipelines").select("*").eq("shop_id", shopId).order("step_order"),
    );
  },
});
export const baysQuery = queryOptions({
  queryKey: ["bays"],
  queryFn: async () => {
    const shopId = await currentShopId();
    return must(supabase.from("bays").select("*").eq("shop_id", shopId).order("display_order"));
  },
});
export const vendorsQuery = queryOptions({
  queryKey: ["vendors"],
  queryFn: async () => {
    const shopId = await currentShopId();
    return must(supabase.from("parts_vendors").select("*").eq("shop_id", shopId).order("name"));
  },
});
export const staffQuery = queryOptions({
  queryKey: ["staff"],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("admin_read", { section: "staff" });
    if (error) throw error;
    return data as unknown as (Pick<
      T["profiles"]["Row"],
      "id" | "email" | "is_active" | "first_name" | "last_name"
    > & { role: T["user_roles"]["Row"]["role"] })[];
  },
});
export function activeBayOrders(orders: BoardOrder[], statuses: Status[]) {
  const terminal = new Set(statuses.filter((s) => s.is_terminal).map((s) => s.id));
  return orders.filter((o) => !o.is_archived && !terminal.has(o.current_status_id!));
}
export const BOARD_PAGE_SIZE = 100;
const BOARD_DETAIL_PAGE_SIZE = 500;

export const boardStageHistoryQuery = (shopId: string | undefined, orderIds: string[]) =>
  queryOptions({
    queryKey: ["board", "stage-history", shopId, orderIds],
    enabled: !!shopId && orderIds.length > 0,
    queryFn: async () => {
      const byOrder: Record<string, { from: string; to: string }[]> = {};
      for (let start = 0; start < orderIds.length; start += BOARD_PAGE_SIZE) {
        const ids = orderIds.slice(start, start + BOARD_PAGE_SIZE);
        for (let offset = 0; ; offset += BOARD_DETAIL_PAGE_SIZE) {
          const events = await must(
            supabase
              .from("audit_events")
              .select("repair_order_id,payload")
              .eq("shop_id", shopId!)
              .eq("event_type", "STATUS_TRANSITION")
              .in("repair_order_id", ids)
              .order("created_at")
              .order("id")
              .range(offset, offset + BOARD_DETAIL_PAGE_SIZE - 1),
          );
          for (const { repair_order_id: orderId, payload } of events) {
            if (!orderId || !payload || typeof payload !== "object" || Array.isArray(payload))
              continue;
            const { fromStatusId: from, toStatusId: to } = payload;
            if (typeof from === "string" && typeof to === "string")
              (byOrder[orderId] ??= []).push({ from, to });
          }
          if (events.length < BOARD_DETAIL_PAGE_SIZE) break;
        }
      }
      return byOrder;
    },
  });

const pickupOrderFields =
  "id,ro_number,vehicle_year,vehicle_make,vehicle_model,eta_due_at" as const;
export type BoardPickupOrder = Pick<
  BoardOrder,
  "id" | "ro_number" | "vehicle_year" | "vehicle_make" | "vehicle_model" | "eta_due_at"
>;

export const pickupExceptionsQuery = (shopId: string | undefined) =>
  queryOptions({
    queryKey: ["board", "pickup-exceptions", shopId],
    enabled: !!shopId,
    refetchInterval: 30_000,
    queryFn: async () => {
      const cutoff = new Date(Date.now() + 15 * 60_000).toISOString();
      const orders: BoardPickupOrder[] = [];
      for (let offset = 0; ; offset += BOARD_DETAIL_PAGE_SIZE) {
        const page = await must(
          supabase
            .from("board_orders")
            .select(pickupOrderFields)
            .eq("shop_id", shopId!)
            .eq("is_archived", false)
            .eq("is_collected", false)
            .lte("eta_due_at", cutoff)
            .order("eta_due_at")
            .order("id")
            .range(offset, offset + BOARD_DETAIL_PAGE_SIZE - 1),
        );
        orders.push(...page);
        if (page.length < BOARD_DETAIL_PAGE_SIZE) return orders;
      }
    },
  });

export type OrderSearch = {
  query?: string;
  scope?: "active" | "archived" | "all";
  wait?: string;
  vehicleId?: string;
  customerId?: string;
};
export const fetchBoardPage = async (page: number, filters: OrderSearch = {}) => {
  const result = await must(
    supabase.rpc("search_orders", {
      p_query: filters.query ?? "",
      p_scope: filters.scope ?? "active",
      p_wait: filters.wait ?? "all",
      p_page: page,
      p_page_size: BOARD_PAGE_SIZE,
      p_vehicle: filters.vehicleId,
      p_customer: filters.customerId,
    }),
  );
  return result as unknown as { items: BoardOrder[]; total: number };
};
// Bay occupancy must account for every active order, including beyond API row caps.
export const boardQuery = queryOptions({
  queryKey: ["board", "occupancy"],
  queryFn: async () => {
    const orders: BoardOrder[] = [];
    let page = 0;
    for (;;) {
      const result = await fetchBoardPage(page++);
      orders.push(...result.items);
      if (orders.length >= result.total || result.items.length < BOARD_PAGE_SIZE) return orders;
    }
  },
});
export const orderQuery = (id: string) =>
  queryOptions({
    queryKey: ["order", id],
    queryFn: async () => {
      const shopId = await currentShopId();
      return must(
        supabase.from("board_orders").select("*").eq("shop_id", shopId).eq("id", id).maybeSingle(),
      );
    },
  });
export const dviQuery = (orderId: string, inspectionId?: string) =>
  queryOptions({
    queryKey: ["dvi", orderId, inspectionId ?? "latest"],
    queryFn: async () => {
      const shopId = await currentShopId();
      const dvi = await must(
        supabase
          .from("dvi_inspections")
          .select("*")
          .eq("shop_id", shopId)
          .eq("repair_order_id", orderId)
          .match(inspectionId ? { id: inspectionId } : {})
          .order("version", { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
      if (!dvi) return null;
      const [template, items] = await Promise.all([
        must(
          supabase
            .from("dvi_templates")
            .select("*")
            .eq("shop_id", shopId)
            .eq("id", dvi.template_id)
            .maybeSingle(),
        ),
        must(
          supabase
            .from("dvi_items")
            .select("*, dvi_media(*)")
            .eq("shop_id", shopId)
            .eq("dvi_id", dvi.id)
            .order("created_at"),
        ),
      ]);
      return { dvi, template, items };
    },
  });

export const dviTemplatesQuery = queryOptions({
  queryKey: ["dvi-templates"],
  queryFn: async () => {
    const shopId = await currentShopId();
    return must(
      supabase
        .from("dvi_templates")
        .select("*")
        .eq("shop_id", shopId)
        .order("is_default", { ascending: false })
        .order("title"),
    );
  },
});
export const ACTIVITY_PAGE_SIZE = 50;
export const fetchMessagesPage = async (customerId: string, page: number) => {
  const shopId = await currentShopId();
  const start = page * ACTIVITY_PAGE_SIZE;
  return must(
    supabase
      .from("messages")
      .select("*")
      .eq("shop_id", shopId)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + ACTIVITY_PAGE_SIZE - 1),
  );
};
export const fetchHistoryPage = async (orderId: string, page: number) => {
  const shopId = await currentShopId();
  const start = page * ACTIVITY_PAGE_SIZE;
  return must(
    supabase
      .from("audit_events")
      .select("*")
      .eq("shop_id", shopId)
      .eq("repair_order_id", orderId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + ACTIVITY_PAGE_SIZE - 1),
  );
};

/** One subscription per signed-in app shell; refreshes board data when anyone in the shop changes it. */
export function useBoardRealtime(shopId: string | null | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!shopId) return;
    if (scope) {
      // Realtime cannot carry the per-request branch headers.
      const timer = setInterval(() => {
        if (!document.hidden)
          void qc.invalidateQueries({
            predicate: (q) =>
              [
                "board",
                "order",
                "history",
                "messages",
                "dvi",
                "approval-inbox",
                "dvi-versions",
              ].includes(String(q.queryKey[0])),
          });
      }, 15000);
      return () => clearInterval(timer);
    }
    const channel = supabase
      .channel(`shop-live-${shopId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "repair_orders", filter: `shop_id=eq.${shopId}` },
        (payload) => {
          qc.invalidateQueries({ queryKey: ["board"] });
          const id = (payload.new as { id?: string })?.id ?? (payload.old as { id?: string })?.id;
          if (id) {
            qc.invalidateQueries({ queryKey: ["order", id] });
            qc.invalidateQueries({ queryKey: ["history", id] });
            qc.invalidateQueries({ queryKey: ["dvi", id] });
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages", filter: `shop_id=eq.${shopId}` },
        (payload) => {
          const cid = (payload.new as { customer_id?: string })?.customer_id;
          if (cid) qc.invalidateQueries({ queryKey: ["messages", cid] });
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dvi_inspections", filter: `shop_id=eq.${shopId}` },
        (payload) => {
          const rid = (payload.new as { repair_order_id?: string })?.repair_order_id;
          if (rid) qc.invalidateQueries({ queryKey: ["dvi", rid] });
          qc.invalidateQueries({ queryKey: ["approval-inbox"] });
          qc.invalidateQueries({ queryKey: ["dvi-versions"] });
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dvi_items", filter: `shop_id=eq.${shopId}` },
        () => {
          qc.invalidateQueries({ queryKey: ["dvi"] });
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dvi_media", filter: `shop_id=eq.${shopId}` },
        () => {
          qc.invalidateQueries({ queryKey: ["dvi"] });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc, shopId]);
}

export const vehicleLabel = (
  o: Pick<BoardOrder, "vehicle_year" | "vehicle_make" | "vehicle_model">,
) => [o.vehicle_year, o.vehicle_make, o.vehicle_model].filter(Boolean).join(" ");
export const customerLabel = (o: Pick<BoardOrder, "customer_first_name" | "customer_last_name">) =>
  [o.customer_first_name, o.customer_last_name].filter(Boolean).join(" ");

export const approvalInboxQuery = queryOptions({
  queryKey: ["approval-inbox"],
  queryFn: async () => {
    const shopId = await currentShopId();
    const { data, count, error } = await supabase
      .from("dvi_inspections")
      .select("id,repair_order_id,version,customer_authorized_at", { count: "exact" })
      .eq("shop_id", shopId)
      .not("customer_authorized_at", "is", null)
      .is("advisor_acknowledged_at", null)
      .order("customer_authorized_at")
      .limit(50);
    if (error) throw error;
    return { items: data ?? [], count: count ?? 0 };
  },
  refetchInterval: 30_000,
});

export const activeVehicleOrderQuery = (
  shopId?: string,
  vehicleId?: string,
  exceptOrderId?: string,
) =>
  queryOptions({
    queryKey: ["board", "active-vehicle-order", shopId, vehicleId, exceptOrderId],
    enabled: !!shopId && !!vehicleId,
    queryFn: async () => {
      let query = supabase
        .from("repair_orders")
        .select("id, ro_number, status_pipelines!inner(label, is_terminal)")
        .eq("shop_id", shopId!)
        .eq("vehicle_id", vehicleId!)
        .eq("is_archived", false)
        .eq("status_pipelines.is_terminal", false);
      if (exceptOrderId) query = query.neq("id", exceptOrderId);
      const { data, error } = await query.order("created_at", { ascending: false }).limit(1);
      if (error) throw error;
      const order = data?.[0];
      return order
        ? { id: order.id, roNumber: order.ro_number, status: order.status_pipelines!.label }
        : null;
    },
  });

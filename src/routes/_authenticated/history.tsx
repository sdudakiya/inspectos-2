import { createFileRoute, Link } from "@tanstack/react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";
import { fetchBoardPage, BOARD_PAGE_SIZE, customerLabel, vehicleLabel } from "@/lib/shop-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
const searchSchema = z.object({
  vehicleId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
});
export const Route = createFileRoute("/_authenticated/history")({
  validateSearch: (search) => searchSchema.parse(search),
  head: () => ({ meta: [{ title: "Service history — ClaritAuto" }] }),
  component: History,
});
function History() {
  const filters = Route.useSearch();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<"all" | "archived" | "active">("all");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const result = useInfiniteQuery({
    queryKey: ["board", "history", filters, search, scope],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchBoardPage(pageParam, { ...filters, query: search, scope }),
    getNextPageParam: (last, pages) =>
      pages.length * BOARD_PAGE_SIZE < last.total ? pages.length : undefined,
  });
  const orders = result.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-5">
      <h1 className="text-3xl font-bold">
        {filters.vehicleId
          ? "Vehicle service history"
          : filters.customerId
            ? "Customer service history"
            : "All service records"}
      </h1>
      <p className="text-sm text-muted-foreground">
        Search every matching record, including archived work.
      </p>
      <div className="flex flex-wrap gap-3">
        <Input
          aria-label="Search all service records"
          className="max-w-md"
          placeholder="RO, customer, vehicle, plate, VIN, phone…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={200}
        />
        <select
          aria-label="Record status"
          className="rounded border bg-background p-2"
          value={scope}
          onChange={(e) => setScope(e.target.value as typeof scope)}
        >
          <option value="all">All records</option>
          <option value="active">Active records</option>
          <option value="archived">Archived records</option>
        </select>
        {(filters.vehicleId || filters.customerId) && (
          <Link to="/history" search={{}} className="text-primary underline">
            Clear vehicle/customer filter
          </Link>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {result.data?.pages[0]?.total ?? 0} matching records · {orders.length} loaded
      </p>
      {result.isError && (
        <p role="alert">
          Could not load records.{" "}
          <button className="text-primary" onClick={() => result.refetch()}>
            Retry
          </button>
        </p>
      )}
      <ul className="space-y-3">
        {orders.map((order) => (
          <li key={order.id} className="rounded-lg border p-4">
            <Link
              to="/ro/$orderId"
              params={{ orderId: order.id! }}
              className="font-semibold text-primary"
            >
              RO #{order.ro_number} · {customerLabel(order)}
            </Link>
            <p>
              {vehicleLabel(order)} · {order.license_plate ?? "No plate recorded"}
            </p>
            <p className="text-xs text-muted-foreground">
              {new Date(order.created_at!).toLocaleDateString()} ·{" "}
              {order.is_archived ? "Archived" : "Active"}
            </p>
          </li>
        ))}
      </ul>
      {!result.isLoading && !result.isError && !orders.length && (
        <p>No matching service records.</p>
      )}
      {result.hasNextPage && (
        <Button
          variant="secondary"
          disabled={result.isFetchingNextPage}
          onClick={() => result.fetchNextPage()}
        >
          {result.isFetchingNextPage ? "Loading…" : "Load more records"}
        </Button>
      )}
    </div>
  );
}

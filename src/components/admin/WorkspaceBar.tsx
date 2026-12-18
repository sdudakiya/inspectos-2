import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { change, read } from "@/lib/admin";
import { scope } from "@/lib/workspace";
import { useAuth } from "@/lib/auth-context";
import { useRuntime } from "@/lib/admin";
import { toast } from "sonner";
export function WorkspaceBar() {
  const { me } = useAuth();
  const runtime = useRuntime();
  const visit = scope?.visit;
  const [now, tick] = useState(Date.now());
  const q = useQuery({
    queryKey: ["visit", visit],
    queryFn: () => read<{ expires: string } | null>("visit", visit),
    enabled: !!visit,
    refetchInterval: 15000,
    retry: false,
  });
  const left = q.data ? Math.ceil((Date.parse(q.data.expires) - now) / 1000) : 0;
  const back = "/admin/shops?id=" + scope?.shop;
  useEffect(() => {
    if (!scope || !me?.shop) return;
    if (!visit) {
      void change("remember", { shop: scope.shop }).catch(() => {});
      return;
    }
    void change("activity", { visit, resource: scope.path.split("/")[1], operation: "open" }).catch(
      () => location.replace(back),
    );
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visit, me?.shop, back]);
  useEffect(() => {
    if (visit && !q.isPending && (left <= 0 || q.error)) location.replace(back);
  }, [visit, left, q.isPending, q.error, back]);
  async function act(action: string) {
    try {
      await change(action, { visit });
      if (action === "exit") location.replace(back);
      else await q.refetch();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  return visit ? (
    <div className="flex flex-wrap gap-4 px-4 py-2 bg-amber-200 text-amber-950 text-sm font-semibold">
      Support Mode · {me?.shop?.name} · {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}{" "}
      {runtime.data?.settings?.Support?.extensions !== false && (
        <button onClick={() => act("extend")}>Extend</button>
      )}
      <button onClick={() => act("exit")}>Exit support</button>
    </div>
  ) : (
    <div className="flex items-center gap-4 px-4 py-2 border-b text-xs">
      <a href="/workspaces" className="font-medium hover:underline">
        {me?.shop?.name} · Switch workspace
      </a>
      {me?.role === "app_manager" && (
        <a className="text-primary" href="/admin">
          Administration →
        </a>
      )}
    </div>
  );
}

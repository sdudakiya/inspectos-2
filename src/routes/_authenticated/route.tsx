import { OfflineInspectionQueue } from "@/components/operations/OfflineInspectionQueue";
import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { LayoutGrid, LogOut, Settings, Warehouse } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/permissions";
import { useBoardRealtime } from "@/lib/shop-data";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/" });
    const { data: shop, error } = await supabase.rpc("current_shop_id");
    if (error) throw new Error("Could not verify your shop access. Please retry.");
    if (!shop) throw redirect({ to: "/customer" });
  },
  component: AppShell,
});

function AppShell() {
  const { me, can, signOut } = useAuth();
  const navigate = useNavigate();
  useBoardRealtime(me?.shop?.id);

  const nav = [
    { to: "/board", label: "Board", icon: LayoutGrid, show: true },
    { to: "/work", label: "Work", icon: LayoutGrid, show: true },
    { to: "/schedule", label: "Schedule", icon: LayoutGrid, show: true },
    { to: "/reports", label: "Reports", icon: LayoutGrid, show: can("reports.shop") },
    { to: "/branches", label: "Branches", icon: Warehouse, show: can("staff.manage") },
    { to: "/history", label: "History", icon: LayoutGrid, show: true },
    { to: "/bays", label: "BayWatch", icon: Warehouse, show: true },
    {
      to: "/settings",
      label: "Settings",
      icon: Settings,
      show: can("settings.shop") || can("staff.manage"),
    },
  ] as const;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="z-30 shrink-0 border-b bg-sidebar/95 backdrop-blur">
        <div className="flex min-h-14 flex-wrap items-center gap-3 px-3 py-2">
          <Link to="/board" className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded bg-primary font-display text-base font-bold text-primary-foreground">
              C
            </div>
            <div className="leading-tight">
              <div className="font-display text-lg font-bold tracking-wide">ClaritAuto</div>
              <div className="-mt-1 text-[11px] text-muted-foreground">{me?.shop?.name ?? "…"}</div>
            </div>
          </Link>
          <nav
            aria-label="Primary navigation"
            className="order-3 flex w-full min-w-0 items-center gap-1 overflow-x-auto"
          >
            {nav
              .filter((n) => n.show)
              .map((n) => (
                <Link
                  key={n.to}
                  to={n.to}
                  className="flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                  activeProps={{ className: "bg-sidebar-accent text-foreground" }}
                >
                  <n.icon className="h-4 w-4" />
                  {n.label}
                </Link>
              ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-right leading-tight sm:block">
              <div className="text-sm">
                {[me?.firstName, me?.lastName].filter(Boolean).join(" ") || me?.email}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {me?.role ? ROLE_LABELS[me.role] : ""}
              </div>
            </div>
            <button
              aria-label="Sign out"
              className="rounded-md p-2 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
              onClick={async () => {
                await signOut();
                navigate({ to: "/" });
              }}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>
      {can("settings.shop") && me?.shop && !me.shop.setup_completed_at && (
        <div className="shrink-0 border-b bg-primary/10 px-4 py-2 text-sm">
          Finish setting up {me.shop.name}: choose regional settings, review your inspection
          template and invite your team.{" "}
          <Link to="/settings" className="font-semibold text-primary underline">
            Open setup
          </Link>
        </div>
      )}
      <OfflineInspectionQueue />
      <main className="min-h-0 flex-1 overflow-auto">
        <Outlet />
      </main>
    </div>
  );
}

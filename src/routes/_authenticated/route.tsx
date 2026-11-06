import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { LayoutGrid, LogOut, Menu, Settings, Warehouse } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/permissions";
import { useBoardRealtime } from "@/lib/shop-data";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/" });
  },
  component: AppShell,
});

function AppShell() {
  const { me, can, signOut } = useAuth();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useBoardRealtime(me?.shop?.id);

  const nav = [
    { to: "/board", label: "Board", icon: LayoutGrid, show: true },
    { to: "/bays", label: "BayWatch", icon: Warehouse, show: true },
    {
      to: "/settings",
      label: "Settings",
      icon: Settings,
      show: can("settings.shop") || can("staff.manage"),
    },
  ] as const;
  const visibleNav = nav.filter((n) => n.show);

  async function handleSignOut() {
    await signOut();
    setMobileNavOpen(false);
    navigate({ to: "/" });
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b bg-sidebar/95 backdrop-blur">
        <div className="flex h-14 items-center gap-3 px-4 md:gap-6">
          <Link to="/board" className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded bg-primary font-display text-base font-bold text-primary-foreground">
              S
            </div>
            <div className="leading-tight">
              <div className="font-display text-lg font-bold tracking-wide">ShopOS</div>
              <div className="-mt-1 text-[11px] text-muted-foreground">{me?.shop?.name ?? "…"}</div>
            </div>
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {visibleNav.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                activeProps={{ className: "bg-sidebar-accent text-foreground" }}
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-3 md:flex">
            <div className="text-right leading-tight">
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
              onClick={handleSignOut}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-auto min-h-11 min-w-11 md:hidden"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </Button>
        </div>
      </header>

      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="w-[85vw] px-4">
          <SheetHeader className="mb-4 text-left">
            <SheetTitle>ShopOS</SheetTitle>
            <p className="text-xs text-muted-foreground">{me?.shop?.name ?? ""}</p>
          </SheetHeader>
          <div className="space-y-1">
            {visibleNav.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setMobileNavOpen(false)}
                className="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                activeProps={{ className: "bg-sidebar-accent text-foreground" }}
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </Link>
            ))}
          </div>
          <div className="mt-6 border-t pt-4">
            <p className="text-sm font-medium">
              {[me?.firstName, me?.lastName].filter(Boolean).join(" ") || me?.email}
            </p>
            <p className="text-xs text-muted-foreground">{me?.role ? ROLE_LABELS[me.role] : ""}</p>
            <Button variant="outline" className="mt-3 min-h-11 w-full justify-start" onClick={handleSignOut}>
              <LogOut className="mr-2 h-4 w-4" /> Sign out
            </Button>
          </div>
        </SheetContent>
      </Sheet>
      <main className="flex-1 pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        <Outlet />
      </main>
      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid min-h-16 border-t bg-sidebar/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        style={{ gridTemplateColumns: `repeat(${visibleNav.length}, minmax(0, 1fr))` }}
      >
        {visibleNav.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            className="flex min-h-16 flex-col items-center justify-center gap-1 px-2 text-muted-foreground transition-colors hover:text-foreground"
            activeProps={{ className: "text-primary" }}
          >
            <n.icon className="h-5 w-5" />
            <span className="text-[11px] font-medium">{n.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

import { RuntimeGate } from "@/components/admin/Runtime";
import { scope } from "@/lib/workspace";
import { WorkspaceBar } from "@/components/admin/WorkspaceBar";
import { OfflineInspectionQueue } from "@/components/operations/OfflineInspectionQueue";
import {
  createFileRoute,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useMatches,
} from "@tanstack/react-router";
import {
  CalendarDays,
  ChevronDown,
  ClipboardList,
  History,
  LayoutGrid,
  LogOut,
  MoreHorizontal,
  Plus,
  Settings,
  TrendingUp,
  Warehouse,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/permissions";
import { useBoardRealtime } from "@/lib/shop-data";

import { cn } from "@/lib/utils";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { EditProfileDialog } from "@/components/profile/EditProfileDialog";

import { Palette } from "lucide-react";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getUser();
    if (!data.user)
      throw redirect({
        to: "/",
        search: {
          next:
            typeof window === "undefined"
              ? location.href
              : window.location.pathname + window.location.search,
        },
      });
    const { data: shop, error } = await supabase.rpc("current_shop_id");
    if (error) throw new Error("Could not verify your shop access. Please retry.");
    if (!shop) throw redirect({ href: "/workspaces" });
  },
  component: () => (
    <RuntimeGate>
      <AppShell />
    </RuntimeGate>
  ),
});

/*
 * Navigation items — icons are semantically chosen, not all LayoutGrid.
 * `bottom` controls which items appear in the mobile bottom bar (max 4 + FAB).
 */
const NAV_ITEMS = [
  { to: "/board", label: "Board", icon: LayoutGrid, bottom: true, perm: "board.view" },
  {
    to: "/work",
    label: "Work",
    icon: Wrench,
    bottom: true,
    perm: "dvi.edit || dvi.send || parts.manage || qc.signoff || messages.send",
  },
  {
    to: "/schedule",
    label: "Schedule",
    icon: CalendarDays,
    bottom: true,
    perm: "ro.create || ro.assign_bay",
  },
  { to: "/bays", label: "BayWatch", icon: Warehouse, bottom: false, perm: "ro.assign_bay" },
  {
    to: "/history",
    label: "History",
    icon: History,
    bottom: true,
    perm: "ro.create || reports.shop",
  },
  {
    to: "/reports",
    label: "Reports",
    icon: TrendingUp,
    bottom: false,
    perm: "reports.shop" as const,
  },
  {
    to: "/branches",
    label: "Branches",
    icon: ClipboardList,
    bottom: false,
    perm: "staff.manage" as const,
  },
  { to: "/settings", label: "Settings", icon: Settings, bottom: false, perm: null },
] as const;

function AppShell() {
  const { me, can, signOut } = useAuth();

  const navigate = useNavigate();

  const [moreOpen, setMoreOpen] = useState(false);
  const [quickAdd, setQuickAdd] = useState(false);
  useBoardRealtime(me?.shop?.id);

  const matches = useMatches();
  const activePath = matches[matches.length - 1]?.pathname ?? "";

  const checkPerm = (perm: string | null) => {
    if (!perm) return true;
    if (perm.includes("||")) return perm.split("||").some((p) => can(p.trim() as never));
    return can(perm as never);
  };

  const visibleNav = NAV_ITEMS.filter((n) => checkPerm(n.perm));
  const bottomNav = visibleNav.length <= 4 ? visibleNav : visibleNav.filter((n) => n.bottom);
  const overflowNav = visibleNav.filter((n) => !bottomNav.includes(n));
  const displayName = [me?.firstName, me?.lastName].filter(Boolean).join(" ") || me?.email;

  /* ══ Mobile layout ══════════════════════════════════════ */

  return (
    <div className="workshop flex h-dvh flex-col overflow-hidden">
      {/* ── Mobile top bar ── */}
      <header className="z-30 flex shrink-0 items-center gap-3 border-b border-border/60 bg-sidebar/90 px-4 py-2.5 backdrop-blur-xl safe-top">
        <a
          href="/workspaces"
          aria-label={`Switch workspace, ${me?.shop?.name ?? "ClaritAuto"}`}
          className="flex min-w-0 items-center gap-2.5"
        >
          <div className="brand-icon grid h-8 w-8 place-items-center rounded-lg bg-primary font-display text-sm font-bold text-primary-foreground shadow-glow-primary">
            C
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1 font-display text-sm font-bold">
              <span className="truncate">{me?.shop?.name ?? "ClaritAuto"}</span>
              <ChevronDown className="shrink-0" size={14} />
            </div>
            {me?.role && (
              <div className="text-xs text-muted-foreground">{ROLE_LABELS[me.role]}</div>
            )}
          </div>
        </a>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <EditProfileDialog
            trigger={
              <button
                type="button"
                aria-label="Edit profile name"
                className="grid h-8 w-8 place-items-center rounded-xl bg-primary/10 text-xs font-bold text-primary active:scale-95 transition-transform"
                title={`Signed in as ${displayName} · Click to edit name`}
              >
                {(me?.firstName?.[0] ?? me?.email?.[0] ?? "?").toUpperCase()}
              </button>
            }
          />
          <ThemeSwitcher
            className="h-8 w-8 rounded-lg p-0 border-0 bg-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            trigger={
              <button
                type="button"
                aria-label="Change theme"
                className="rounded-lg p-2 text-muted-foreground active:bg-accent active:text-foreground"
              >
                <Palette className="h-4 w-4" />
              </button>
            }
          />
          <button
            aria-label="Sign out"
            className="rounded-lg p-2 text-muted-foreground active:bg-accent active:text-foreground"
            onClick={async () => {
              await signOut();
              navigate({ to: "/" });
            }}
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {can("settings.shop") && me?.shop && !me.shop.setup_completed_at && <ShopSetupBanner />}

      {!scope?.visit && <OfflineInspectionQueue />}

      <WorkspaceBar />
      {/* ── Main content ── */}
      <main className="min-h-0 flex-1 overflow-auto">
        <Outlet />
      </main>

      {/* ── Bottom tab bar ── */}
      <nav
        data-bottombar
        aria-label="Primary navigation"
        className="z-30 shrink-0 border-t border-border/60 bg-sidebar/95 backdrop-blur-xl safe-bottom"
      >
        <div className="mx-auto flex max-w-2xl items-end justify-around px-1 pb-1 pt-1.5">
          {bottomNav.slice(0, 2).map((n) => (
            <BottomTab key={n.to} item={n} active={activePath.startsWith(n.to)} />
          ))}

          {/* Center FAB — Quick Add */}
          {can("ro.create") && (
            <button
              aria-label="Check in a vehicle"
              className="check-in relative grid size-13 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-glow-primary transition-transform active:scale-95"
              onClick={() => setQuickAdd(true)}
            >
              <Plus className="h-5 w-5" strokeWidth={2.5} />
            </button>
          )}

          {bottomNav.slice(2, 4).map((n) => (
            <BottomTab key={n.to} item={n} active={activePath.startsWith(n.to)} />
          ))}

          {/* More button */}
          {overflowNav.length > 0 && (
            <button
              aria-label="More pages"
              className={cn(
                "flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg text-muted-foreground transition-colors active:text-foreground",
                moreOpen && "text-primary",
              )}
              onClick={() => setMoreOpen(true)}
            >
              <MoreHorizontal className="h-5 w-5" />
              <span className="text-[11px] font-semibold leading-none">More</span>
            </button>
          )}
        </div>
      </nav>

      {/* ── More drawer (bottom sheet) ── */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          onClick={() => setMoreOpen(false)}
        >
          <div className="absolute inset-0 bg-black/60 animate-fade-in" />
          <div
            className="relative z-10 max-h-[90dvh] overflow-auto glass-raised rounded-t-2xl pb-6 safe-bottom animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto my-3 h-1 w-10 rounded-full bg-muted-foreground/30" />
            <div className="px-4 pb-2">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold">More</h2>
                <button
                  aria-label="Close"
                  className="rounded-lg p-2 text-muted-foreground active:bg-accent"
                  onClick={() => setMoreOpen(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {overflowNav.map((n) => (
                  <Link
                    key={n.to}
                    to={n.to}
                    className={cn(
                      "flex flex-col items-center gap-2 rounded-xl p-4 text-muted-foreground transition-colors active:bg-accent",
                      activePath.startsWith(n.to) && "bg-accent text-foreground",
                    )}
                    onClick={() => setMoreOpen(false)}
                  >
                    <n.icon className="h-6 w-6" />
                    <span className="text-xs font-medium">{n.label}</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {can("ro.create") && quickAdd && <QuickAddDialog open onClose={() => setQuickAdd(false)} />}
    </div>
  );
}

function ShopSetupBanner() {
  return (
    <aside
      aria-label="First-time shop setup"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-primary/30 bg-primary/10 px-4 py-3 text-sm"
    >
      <div>
        <p className="font-semibold">Set up your shop</p>
        <p className="text-muted-foreground">
          Choose the region, currency and time zone for customer estimates and pickup.
        </p>
      </div>
      <Link
        to="/settings"
        search={{ section: "shop" }}
        className="rounded-md bg-primary px-3 py-2 font-semibold text-primary-foreground"
      >
        Open shop setup
      </Link>
    </aside>
  );
}

function BottomTab({ item, active }: { item: (typeof NAV_ITEMS)[number]; active: boolean }) {
  return (
    <Link
      to={item.to}
      className={cn(
        "flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg transition-colors",
        active ? "text-primary" : "text-muted-foreground active:text-foreground",
      )}
    >
      <item.icon className={cn("h-5 w-5", active && "stroke-[2.5]")} />
      <span className={cn("text-[11px] font-semibold leading-none", active && "font-semibold")}>
        {item.label}
      </span>
    </Link>
  );
}

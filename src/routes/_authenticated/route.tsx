import { useRuntime } from "@/lib/admin";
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
} from "lucide-react";
import { useState, type MouseEventHandler } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/permissions";
import { useBoardRealtime } from "@/lib/shop-data";

import { cn } from "@/lib/utils";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { EditProfileDialog } from "@/components/profile/EditProfileDialog";

import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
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
    perm: "repair.perform || dvi.edit || dvi.send || parts.manage || qc.signoff || messages.send",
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

const AppShell = () => {
  const { me, can, signOut } = useAuth();

  const navigate = useNavigate();
  const exitWorkspace: MouseEventHandler<HTMLButtonElement> = async () => {
    await signOut();
    await navigate({ to: "/" });
  };

  const [moreOpen, setMoreOpen] = useState(false);
  const [quickAdd, setQuickAdd] = useState(false);
  useBoardRealtime(me?.shop?.id);

  const matches = useMatches();
  const activePath = matches.at(-1)?.pathname ?? "";
  const hasBoardCheckIn = matches.some((match) => match.routeId === "/_authenticated/board");
  const checkPerm = (perm: string | null) => {
    if (!perm) return true;
    if (perm.includes("||")) return perm.split("||").some((p) => can(p.trim() as never));
    return can(perm as never);
  };

  const features = useRuntime().data?.features;
  const visibleNav = NAV_ITEMS.filter(
    (n) =>
      checkPerm(n.perm) &&
      !(n.to === "/reports" && features?.reports === false) &&
      !(n.to === "/bays" && features?.bays === false),
  );
  const bottomNav = visibleNav.length <= 4 ? visibleNav : visibleNav.filter((n) => n.bottom);
  const overflowNav = visibleNav.filter((n) => !bottomNav.includes(n));
  const displayName = [me?.firstName, me?.lastName].filter(Boolean).join(" ") || me?.email;

  /* ══ Mobile layout ══════════════════════════════════════ */

  return (
    <div className="workshop flex h-stable-screen flex-col overflow-hidden">
      {/* ── Mobile top bar ── */}
      <header className="z-30 flex shrink-0 items-center gap-3 border-b border-border/60 bg-sidebar/90 px-4 py-2.5 backdrop-blur-xl safe-top">
        <a
          href="/workspaces"
          aria-label={[
            me?.shop?.name ?? "ClaritAuto",
            me?.role && ROLE_LABELS[me.role],
            "Switch workspace",
          ]
            .filter(Boolean)
            .join(" ")}
          className="flex min-w-0 items-center gap-2.5"
        >
          <div className="brand-icon grid h-8 w-8 place-items-center rounded-lg bg-primary font-display text-sm font-bold text-primary-foreground shadow-glow-primary">
            C
          </div>
          <div className="min-w-0 leading-tight">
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
            onClick={exitWorkspace}
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {can("settings.shop") && me?.shop && !me.shop.setup_completed_at && <ShopSetupBanner />}

      {!scope?.visit && <OfflineInspectionQueue />}

      <WorkspaceBar />
      {/* ── Main content ── */}
      <main className="min-h-0 min-w-0 flex-1 overflow-auto [scrollbar-gutter:stable]">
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
          {can("ro.create") && !hasBoardCheckIn && (
            <button
              aria-label="Check in a vehicle"
              aria-expanded={quickAdd}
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
            <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
              <DialogTrigger
                aria-label="More pages"
                className={cn(
                  "flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 rounded-lg text-muted-foreground",
                  (moreOpen || overflowNav.some((n) => activePath.startsWith(n.to))) &&
                    "text-primary",
                )}
              >
                <MoreHorizontal className="h-5 w-5" />
                <span className="text-[11px] font-semibold leading-none">More</span>
              </DialogTrigger>
              <DialogContent aria-describedby={undefined}>
                <DialogTitle>More</DialogTitle>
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
              </DialogContent>
            </Dialog>
          )}
        </div>
      </nav>

      {can("ro.create") && quickAdd && <QuickAddDialog open onClose={() => setQuickAdd(false)} />}
    </div>
  );
};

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
  const { icon: Icon, label, to } = item;
  const content = (
    <>
      <Icon className={cn("size-5", active && "stroke-[2.5]")} />
      <span className="text-[11px] font-semibold leading-none">{label}</span>
    </>
  );
  const tabProps = {
    to,
    children: content,
    className: cn(
      "flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 whitespace-nowrap transition-colors",
      active ? "bg-primary/10 text-primary" : "text-muted-foreground active:text-foreground",
    ),
  };
  return <Link {...tabProps} aria-current={active ? "page" : undefined} />;
}

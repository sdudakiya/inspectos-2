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
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  History,
  LayoutGrid,
  LogOut,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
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
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { QuickAddDialog } from "@/components/board/QuickAddDialog";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { EditProfileDialog } from "@/components/profile/EditProfileDialog";
import { useTheme } from "@/lib/theme";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Palette, User } from "lucide-react";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/", search: { next: location.href } });
    const { data: shop, error } = await supabase.rpc("current_shop_id");
    if (error) throw new Error("Could not verify your shop access. Please retry.");
    if (!shop) throw redirect({ to: "/customer" });
  },
  component: AppShell,
});

/*
 * Navigation items — icons are semantically chosen, not all LayoutGrid.
 * `bottom` controls which items appear in the mobile bottom bar (max 4 + FAB).
 */
const NAV_ITEMS = [
  { to: "/board", label: "Board", icon: LayoutGrid, bottom: true, perm: null },
  { to: "/work", label: "Work", icon: Wrench, bottom: true, perm: null },
  { to: "/schedule", label: "Schedule", icon: CalendarDays, bottom: true, perm: null },
  { to: "/bays", label: "BayWatch", icon: Warehouse, bottom: false, perm: null },
  { to: "/history", label: "History", icon: History, bottom: true, perm: null },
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
  const { currentThemeConfig } = useTheme();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem("claritauto-sidebar") !== "collapsed";
    } catch {
      return true;
    }
  });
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
  const bottomNav = visibleNav.filter((n) => n.bottom);
  const overflowNav = visibleNav.filter((n) => !n.bottom);
  const displayName = [me?.firstName, me?.lastName].filter(Boolean).join(" ") || me?.email;

  /* ══ Mobile layout ══════════════════════════════════════ */
  if (isMobile) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden">
        <a
          href="#workshop-main"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground"
        >
          Skip to content
        </a>
        {/* ── Mobile top bar ── */}
        <header className="z-30 flex shrink-0 items-center gap-3 border-b border-border/60 bg-sidebar/90 px-4 py-2.5 backdrop-blur-xl safe-top">
          <Link to="/board" className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary font-display text-sm font-bold text-primary-foreground shadow-glow-primary">
              C
            </div>
            <div className="leading-tight">
              <div className="font-display text-base font-bold">
                {me?.shop?.name ?? "ClaritAuto"}
              </div>
              {me?.role && (
                <div className="text-xs text-muted-foreground">{ROLE_LABELS[me.role]}</div>
              )}
            </div>
          </Link>
          <div className="ml-auto flex items-center gap-1.5">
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

        <OfflineInspectionQueue />

        {/* ── Main content ── */}
        <main id="workshop-main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto">
          <Outlet />
        </main>

        {/* ── Bottom tab bar ── */}
        <nav
          data-bottombar
          aria-label="Primary navigation"
          className="z-30 shrink-0 border-t border-border/60 bg-sidebar/95 backdrop-blur-xl safe-bottom"
        >
          <div className="mx-auto flex max-w-lg items-end justify-around px-1 pb-1 pt-1.5">
            {bottomNav.slice(0, 2).map((n) => (
              <BottomTab key={n.to} item={n} active={activePath.startsWith(n.to)} />
            ))}

            {/* Center FAB — Quick Add */}
            <button
              aria-label="Check in a vehicle"
              className="relative -mt-4 grid h-12 w-12 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-glow-primary transition-transform active:scale-95"
              onClick={() => setQuickAdd(true)}
            >
              <Plus className="h-5 w-5" strokeWidth={2.5} />
            </button>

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
                <span className="text-[10px] font-medium leading-none">More</span>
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
              className="relative z-10 glass-raised rounded-t-2xl pb-6 safe-bottom animate-slide-up"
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

        {quickAdd && <QuickAddDialog open onClose={() => setQuickAdd(false)} />}
      </div>
    );
  }

  /* ══ Desktop layout ═════════════════════════════════════ */
  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-dvh overflow-hidden">
        <a
          href="#workshop-main"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground"
        >
          Skip to content
        </a>
        {/* ── Sidebar ── */}
        <aside
          data-nav
          className={cn(
            "z-30 flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-out",
            sidebarOpen ? "w-56" : "w-16",
          )}
        >
          {/* Logo */}
          <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-sidebar-border px-3">
            <Link to="/board" className="flex items-center gap-2.5 overflow-hidden">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary font-display text-sm font-bold text-primary-foreground shadow-glow-primary">
                C
              </div>
              {sidebarOpen && (
                <div className="min-w-0 animate-fade-in leading-tight">
                  <div className="font-display text-base font-bold tracking-tight">ClaritAuto</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {me?.shop?.name ?? "…"}
                  </div>
                </div>
              )}
            </Link>
          </div>

          {/* Nav items */}
          <nav
            aria-label="Primary navigation"
            className="flex-1 space-y-1 overflow-y-auto px-2 py-3"
          >
            {visibleNav.map((n) => {
              const isActive = activePath.startsWith(n.to);
              const link = (
                <Link
                  key={n.to}
                  to={n.to}
                  aria-label={n.label}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "group flex h-10 items-center gap-3 rounded-lg px-2.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-primary/10 text-foreground"
                      : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  )}
                >
                  <n.icon
                    className={cn(
                      "h-[18px] w-[18px] shrink-0 transition-colors",
                      isActive && "text-primary",
                    )}
                  />
                  {sidebarOpen && <span className="truncate animate-fade-in">{n.label}</span>}
                  {isActive && !sidebarOpen && <span className="sr-only">{n.label} (current)</span>}
                </Link>
              );

              if (sidebarOpen) return <div key={n.to}>{link}</div>;

              return (
                <Tooltip key={n.to}>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent side="right" className="font-medium">
                    {n.label}
                  </TooltipContent>
                </Tooltip>
              );
            })}

            {/* Quick Add button */}
            <div className="pt-2">
              {sidebarOpen ? (
                <button
                  className="flex h-10 w-full items-center gap-3 rounded-lg bg-primary/10 px-2.5 text-sm font-medium text-primary transition-colors hover:bg-primary/20"
                  onClick={() => setQuickAdd(true)}
                >
                  <Plus className="h-[18px] w-[18px] shrink-0" />
                  <span className="animate-fade-in">Check in vehicle</span>
                </button>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      className="flex h-10 w-full items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors hover:bg-primary/20"
                      onClick={() => setQuickAdd(true)}
                      aria-label="Check in a vehicle"
                    >
                      <Plus className="h-[18px] w-[18px]" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="font-medium">
                    Check in vehicle
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          </nav>

          {/* Bottom: theme switcher + user + collapse toggle */}
          <div className="shrink-0 space-y-1.5 border-t border-sidebar-border px-2 py-3">
            {/* Theme switcher */}
            {sidebarOpen ? (
              <ThemeSwitcher
                trigger={
                  <button className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground">
                    <Palette className="h-4 w-4 shrink-0" />
                    <span className="truncate">Theme: {currentThemeConfig.name}</span>
                  </button>
                }
              />
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <ThemeSwitcher
                    trigger={
                      <button
                        aria-label="Change theme"
                        className="flex h-9 w-full items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                      >
                        <Palette className="h-4 w-4" />
                      </button>
                    }
                  />
                </TooltipTrigger>
                <TooltipContent side="right">Theme: {currentThemeConfig.name}</TooltipContent>
              </Tooltip>
            )}

            {/* User info */}
            {sidebarOpen ? (
              <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
                <EditProfileDialog
                  trigger={
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 text-left transition-colors hover:bg-sidebar-accent group cursor-pointer"
                      title="Click to edit profile name"
                    >
                      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent font-medium text-xs text-accent-foreground group-hover:ring-1 group-hover:ring-primary transition-all">
                        {(me?.firstName?.[0] ?? me?.email?.[0] ?? "?").toUpperCase()}
                      </div>
                      <div className="min-w-0 animate-fade-in leading-tight">
                        <div className="truncate text-sm font-medium group-hover:text-primary transition-colors">
                          {displayName}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {me?.role ? ROLE_LABELS[me.role] : ""}
                        </div>
                      </div>
                    </button>
                  }
                />
                <button
                  aria-label="Sign out"
                  className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                  onClick={async () => {
                    await signOut();
                    navigate({ to: "/" });
                  }}
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <EditProfileDialog
                    trigger={
                      <button
                        aria-label="Edit profile"
                        className="flex h-10 w-full items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                      >
                        <div className="grid h-7 w-7 place-items-center rounded-full bg-accent font-medium text-xs text-accent-foreground">
                          {(me?.firstName?.[0] ?? me?.email?.[0] ?? "?").toUpperCase()}
                        </div>
                      </button>
                    }
                  />
                </TooltipTrigger>
                <TooltipContent side="right">{displayName} (Click to edit)</TooltipContent>
              </Tooltip>
            )}

            {!sidebarOpen && (
              <button
                aria-label="Sign out"
                title="Sign out"
                className="flex h-9 w-full items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                onClick={async () => {
                  await signOut();
                  void navigate({ to: "/" });
                }}
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}

            {/* Collapse toggle */}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
                  className="flex h-9 w-full items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                  onClick={() =>
                    setSidebarOpen((value) => {
                      const next = !value;
                      try {
                        localStorage.setItem("claritauto-sidebar", next ? "expanded" : "collapsed");
                      } catch {
                        /* Navigation still works when storage is unavailable. */
                      }
                      return next;
                    })
                  }
                >
                  {sidebarOpen ? (
                    <PanelLeftClose className="h-4 w-4" />
                  ) : (
                    <PanelLeftOpen className="h-4 w-4" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{sidebarOpen ? "Collapse" : "Expand"}</TooltipContent>
            </Tooltip>
          </div>
        </aside>

        {/* ── Main area ── */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {can("settings.shop") && me?.shop && !me.shop.setup_completed_at && <ShopSetupBanner />}

          <OfflineInspectionQueue />

          <main id="workshop-main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto">
            <Outlet />
          </main>
        </div>

        {quickAdd && <QuickAddDialog open onClose={() => setQuickAdd(false)} />}
      </div>
    </TooltipProvider>
  );
}

/* ═══════════════════════════════════════════════════════
   Bottom tab (mobile)
   ═══════════════════════════════════════════════════════ */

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
      <item.icon className="h-5 w-5" />
      <span className={cn("text-[10px] font-medium leading-none", active && "font-semibold")}>
        {item.label}
      </span>
    </Link>
  );
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react/pure";
import type { AnchorHTMLAttributes, ComponentType, ReactNode } from "react";
import { can as canRole, type Permission, type Role } from "@/lib/permissions";

const mock = vi.hoisted(() => {
  const shop = {
    id: "shop-1",
    name: "Test Shop",
    phone_number: null,
    feature_flags: {},
    timezone: "UTC",
    country_code: "US",
    currency_code: "USD",
    locale: "en-US",
    distance_unit: "mi",
    setup_completed_at: "2026-01-01T00:00:00Z",
  };
  const meByRole: Record<string, unknown> = {};
  const getMe = (role: string) => {
    if (!meByRole[role]) {
      meByRole[role] = {
        userId: "user-1",
        email: "user@example.com",
        firstName: "Test",
        lastName: "User",
        role,
        shop,
      };
    }
    return meByRole[role];
  };
  return {
    role: "technician" as Role,
    getMe,
    rpc: vi.fn(),
    query: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    signOut: vi.fn(),
    setTheme: vi.fn(),
    setMode: vi.fn(),
    qc: { invalidateQueries: vi.fn(), cancelQueries: vi.fn(), clear: vi.fn() },
  };
});

vi.mock("@/components/ui/ThemeSwitcher", () => ({ ThemeSwitcher: () => null }));
vi.mock("@/components/board/QuickAddDialog", () => ({ QuickAddDialog: () => null }));
vi.mock("@/components/operations/OfflineInspectionQueue", () => ({
  OfflineInspectionQueue: () => null,
}));
vi.mock("@/components/profile/EditProfileDialog", () => ({
  EditProfileDialog: ({ trigger }: { trigger: ReactNode }) => <>{trigger}</>,
}));
vi.mock("@/components/operations/StockPanel", () => ({ StockPanel: () => null }));
vi.mock("@/lib/shop-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/shop-data")>();
  return {
    ...actual,
    useBoardRealtime: () => {},
  };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mock.rpc,
    from: () => ({
      select: () => Promise.resolve({ data: [], error: null }),
    }),
  },
}));
vi.mock("@/lib/theme-context", () => ({
  THEMES: [{ id: "midnight", name: "Midnight", preview: "" }],
  useTheme: () => ({
    theme: "midnight",
    setTheme: mock.setTheme,
    mode: "dark",
    setMode: mock.setMode,
    currentThemeConfig: { id: "midnight", name: "Midnight" },
  }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    me: mock.getMe(mock.role),
    can: (p: Permission) => canRole(mock.role, p),
    refresh: mock.refresh,
    signOut: mock.signOut,
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  queryOptions: (options: unknown) => options,
  useQuery: mock.query,
  useMutation: vi.fn(),
  useInfiniteQuery: () => ({ data: { pages: [] }, isError: false, hasNextPage: false }),
  useQueryClient: () => mock.qc,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => ({}),
    useParams: () => ({ orderId: "ro-1" }),
  }),
  useNavigate: () => mock.navigate,
  useMatches: () => [{ pathname: "/board" }],
  Outlet: () => <div data-testid="outlet" />,
  Link: ({
    children,
    to,
    ...props
  }: { children: ReactNode; to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

import { Route as ShellRoute } from "@/routes/_authenticated/route";
import { Route as SettingsRoute } from "@/routes/_authenticated/settings";
import { Route as WorkRoute } from "@/routes/_authenticated/work";

const AppShell = ShellRoute.options.component as ComponentType;
const Settings = SettingsRoute.options.component as ComponentType;
const Work = WorkRoute.options.component as ComponentType;

beforeEach(() => {
  mock.query.mockReturnValue({ data: [], isPending: false, isError: false, refetch: vi.fn() });
});

afterEach(() => {
  cleanup();
});

describe("role visibility & access management UI", () => {
  it("hides Check-in, Schedule, BayWatch, History, Reports, and Branches from technicians", () => {
    mock.role = "technician";
    render(<AppShell />);
    expect(screen.queryByRole("button", { name: /Check in a vehicle/i })).toBeNull();
    expect(screen.queryByRole("link", { name: "Schedule" })).toBeNull();
    expect(screen.queryByRole("link", { name: "BayWatch" })).toBeNull();
    expect(screen.queryByRole("link", { name: "History" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Reports" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Branches" })).toBeNull();
    expect(screen.getByRole("link", { name: "Board" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Work" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Settings" })).toBeVisible();
  });

  it("shows only role-relevant queues in Work", () => {
    mock.role = "technician";
    render(<Work />);
    expect(screen.getByRole("button", { name: /^My Assigned Work/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "QC Pending" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Inspections & Approvals" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Parts Blockers" })).toBeNull();
    cleanup();

    mock.role = "advisor";
    render(<Work />);
    expect(screen.getByRole("button", { name: /^Inspections & Approvals/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Handovers/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "My Assigned Work" })).toBeNull();
    cleanup();

    mock.role = "quality_analyst";
    render(<Work />);
    expect(screen.getByRole("button", { name: /^QC Pending/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Failed checks/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Inspections & Approvals" })).toBeNull();
    cleanup();
    mock.role = "parts_specialist";
    render(<Work />);
    expect(screen.getByRole("button", { name: /^Parts Blockers/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "My Assigned Work" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Inspections & Approvals" })).toBeNull();
    expect(screen.queryByRole("button", { name: "QC Pending" })).toBeNull();
  });

  it("exposes Access Management settings tab exclusively to app_manager", () => {
    mock.role = "owner";
    render(<Settings />);
    expect(screen.getByRole("tab", { name: "Staff & Roles" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: "Access Management" })).toBeNull();
    cleanup();

    mock.role = "technician";
    render(<Settings />);
    expect(screen.queryByRole("tab", { name: "Staff & Roles" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Bays & Vendors" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Pipeline" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "DVI Templates" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Access Management" })).toBeNull();
    cleanup();

    mock.role = "app_manager";
    render(<Settings />);
    expect(screen.getByRole("tab", { name: "Access Management" })).toBeVisible();
  });
});

import { page } from "vitest/browser";
import { expect, it, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react/pure";
import type { ComponentType, ReactNode } from "react";
import { Route as Board } from "@/routes/_authenticated/board";
import { Route as Schedule } from "@/routes/_authenticated/schedule";
import { Route as Bays } from "@/routes/_authenticated/bays";
import { Route as History } from "@/routes/_authenticated/history";
import { Route as Work } from "@/routes/_authenticated/work";
import { Route as Reports } from "@/routes/_authenticated/reports";
import { Route as Branches } from "@/routes/_authenticated/branches";
import { Route as Settings } from "@/routes/_authenticated/settings";
import { LoadingRows } from "@/components/ui/skeleton";

vi.mock("@/api/shop.functions", () => ({
  transitionOrder: vi.fn(),
  quickAddOrder: vi.fn(),
  inviteStaff: vi.fn(),
  updateProfile: vi.fn(),
  recordWhatsAppOpening: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const auth = vi.hoisted(() => ({
  me: {
    userId: "owner",
    role: "owner",
    shop: {
      id: "shop",
      name: "Example Garage",
      feature_flags: {},
      timezone: "America/Chicago",
      distance_unit: "mi",
      country_code: "US",
      locale: "en-US",
      currency_code: "USD",
    },
  },
  can: () => true,
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => ({}) }),
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  queryOptions: (o: unknown) => o,
  useQueryClient: () => ({}),
  useInfiniteQuery: () => ({ data: { pages: [{ items: [], total: 0 }] }, isSuccess: true }),
  useQuery: ({ queryKey: [name, kind] }: { queryKey: string[] }) => ({
    isSuccess: true,
    data:
      name === "customer-auto-match"
        ? null
        : kind === "queue"
          ? { items: [], counts: {} }
          : kind === "stock"
            ? { items: [], total: 0 }
            : [],
  }),
  useMutation: vi.fn(),
}));

afterEach(cleanup);
for (const [name, route] of Object.entries({
  Board,
  Schedule,
  Bays,
  History,
  Work,
  Reports,
  Branches,
  Settings,
})) {
  it(name + " fits phone, tablet and desktop widths", async () => {
    const Screen = route.options.component as ComponentType;
    const { container } = render(
      <div className="workshop">
        <main>
          <Screen />
        </main>
      </div>,
    );
    const main = container.querySelector("main")!;
    expect(main.innerText.trim()).not.toBe("");
    await document.fonts.ready;
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.viewport(width, width === 768 ? 1024 : 844);
      expect(window.innerWidth).toBe(width);
      expect(main.clientWidth).toBeGreaterThan(0);
      expect(main.scrollWidth, name + " overflow at " + width).toBeLessThanOrEqual(
        main.clientWidth + 1,
      );
    }
  });
}
it("reserves the vehicle card before showing its loading shapes", async () => {
  const { container } = render(<LoadingRows label="Loading work" variant="vehicle" count={1} />);
  const shape = container.querySelector(".load-shape")!;
  const height = container.offsetHeight;
  expect(height).toBeGreaterThan(100);
  expect(getComputedStyle(shape).visibility).toBe("hidden");
  await vi.waitFor(() => expect(getComputedStyle(shape).visibility).toBe("visible"));
  expect(container.offsetHeight).toBe(height);
});

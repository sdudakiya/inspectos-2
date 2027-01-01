import { page } from "vitest/browser";
import { expect, it, vi, afterEach } from "vitest";
import axe from "axe-core";
import { render, cleanup, fireEvent, waitFor, within } from "@testing-library/react/pure";
import { transitionOrder } from "@/api/shop.functions";
import type { AnchorHTMLAttributes, ComponentType, ReactNode } from "react";
import { Route as Board } from "@/routes/_authenticated/board";
import { Route as Workshop } from "@/routes/_authenticated/route";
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
vi.mock("@/lib/shop-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/shop-data")>()),
  useBoardRealtime: () => {},
}));
vi.mock("@/components/operations/OfflineInspectionQueue", () => ({
  OfflineInspectionQueue: () => null,
}));
vi.mock("@/components/ui/ThemeSwitcher", () => ({
  ThemeSwitcher: ({ trigger }: { trigger: ReactNode }) => trigger,
}));
vi.mock("@/components/profile/EditProfileDialog", () => ({
  EditProfileDialog: ({ trigger }: { trigger: ReactNode }) => trigger,
}));
const auth = vi.hoisted(() => ({
  me: {
    userId: "owner",
    role: "owner",
    firstName: "Sam",
    shop: {
      id: "shop",
      name: "Example Garage",
      feature_flags: {},
      timezone: "America/Chicago",
      distance_unit: "mi",
      country_code: "US",
      locale: "en-US",
      currency_code: "USD",
      setup_completed_at: "2026-01-01T00:00:00Z",
    },
  },
  can: () => true,
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => ({}) }),
  Link: ({
    children,
    to,
    className,
    "aria-current": current,
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) => (
    <a href={to} className={className} aria-current={current}>
      {children}
    </a>
  ),
  redirect: vi.fn(),
  useNavigate: () => vi.fn(),
  useMatches: () => [{ pathname: "/board", routeId: "/_authenticated/board" }],
  Outlet: () => {
    const Screen = Board.options.component as ComponentType;
    return <Screen />;
  },
}));
const boardData = vi.hoisted(() => ({ populated: false, now: Date.now() }));
vi.mock("@tanstack/react-query", () => ({
  queryOptions: (o: unknown) => o,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useInfiniteQuery: () => ({
    data: {
      pages: [
        {
          items: boardData.populated
            ? [
                {
                  id: "later-repair-order",
                  current_status_id: "quality",
                  ro_number: "1043",
                  vehicle_year: 2024,
                  vehicle_make: "Honda",
                  vehicle_model: "Civic",
                  license_plate: "QA-1043",
                  customer_first_name: "Alex",
                  customer_last_name: "Rivera",
                  concern: "Confirm wheel alignment after tire replacement",
                  dvi_status: "approved",
                  status_updated_at: new Date(boardData.now - 12 * 60_000).toISOString(),
                  eta_due_at: new Date(boardData.now + 10 * 60_000).toISOString(),
                },
                {
                  id: "repair-order",
                  current_status_id: "quality",
                  ro_number: "1042",
                  vehicle_year: 2023,
                  vehicle_make: "Toyota",
                  vehicle_model: "Corolla",
                  license_plate: "QA-1042",
                  customer_first_name: "Sam",
                  customer_last_name: "Patel",
                  concern: "Road test after front brake service",
                  dvi_status: "approved",
                  status_updated_at: new Date(boardData.now - 48 * 60_000).toISOString(),
                  eta_due_at: new Date(boardData.now - 24 * 60_000).toISOString(),
                },
                {
                  id: "ready-repair-order",
                  current_status_id: "ready",
                  ro_number: "1040",
                  vehicle_year: 2022,
                  vehicle_make: "Hyundai",
                  vehicle_model: "Tucson",
                  license_plate: "QA-1040",
                  customer_first_name: "Maya",
                  customer_last_name: "Chen",
                  concern: "Battery replacement and charging system check",
                  dvi_status: "approved",
                  status_updated_at: new Date(boardData.now - 16 * 60_000).toISOString(),
                  eta_due_at: new Date(boardData.now + 52 * 60_000).toISOString(),
                },
              ]
            : [],
          total: boardData.populated ? 3 : 0,
        },
      ],
    },
    isSuccess: true,
  }),
  useQuery: ({ queryKey: [name, kind] }: { queryKey: string[] }) => ({
    isSuccess: true,
    data:
      name === "statuses" && boardData.populated
        ? [
            { id: "appointments", status_code: "APPT", step_order: 1, label: "Appointment Booked" },
            {
              id: "intake",
              status_code: "CHECKED_IN",
              step_order: 2,
              label: "Checked In / Intake",
            },
            {
              id: "inspection",
              status_code: "DVI_INSPECTION",
              step_order: 3,
              label: "Digital Inspection (DVI)",
              color_hex: "#0891b2",
            },
            {
              id: "quality",
              status_code: "QUALITY_CONTROL",
              step_order: 6,
              label: "Quality Control / Road Test",
              color_hex: "#5e6876",
            },
            {
              id: "ready",
              status_code: "VEHICLE_READY",
              step_order: 7,
              label: "Vehicle Ready",
              is_terminal: true,
              requires_qc_signoff: true,
              color_hex: "#00694e",
            },
          ]
        : name === "board" && kind === "stage-history"
          ? { "repair-order": [{ from: "intake", to: "quality" }] }
          : name === "board" && kind === "pickup-exceptions" && boardData.populated
            ? [
                {
                  id: "repair-order",
                  ro_number: "1042",
                  vehicle_year: 2023,
                  vehicle_make: "Toyota",
                  vehicle_model: "Corolla",
                  eta_due_at: new Date(boardData.now - 24 * 60_000).toISOString(),
                },
                {
                  id: "not-on-loaded-page",
                  ro_number: "1078",
                  vehicle_year: 2025,
                  vehicle_make: "Subaru",
                  vehicle_model: "Forester",
                  eta_due_at: new Date(boardData.now + 10 * 60_000).toISOString(),
                },
              ]
            : name === "customer-auto-match"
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
it("shows pickup exceptions and per-order stage progress on phone and desktop", async () => {
  boardData.populated = true;
  try {
    const Shell = Workshop.options.component as ComponentType;
    const { container } = render(<Shell />);
    const main = container.querySelector("main")!;
    const board = within(main);
    const stage = board.getByLabelText("Stage");
    const pickupSort = board.getByRole("button", { name: "Pickup first" });
    const checkIn = board.getByRole("button", { name: "Check in" });
    expect(within(container).queryByRole("button", { name: "Check in a vehicle" })).toBeNull();
    const appointmentHeader = board.getByRole("heading", { name: "Appointment Booked" });
    expect(appointmentHeader.closest("section")?.querySelector("header")?.textContent).toContain(
      "+ Book",
    );
    const card = board.getByRole("heading", { name: "2023 Toyota Corolla" }).closest("article")!;
    const exceptions = board.getByRole("region", { name: "Pickup exceptions" });
    expect(within(exceptions).getByText("2 to review")).toBeVisible();
    expect(within(exceptions).getByRole("link", { name: /Forester.*1078/ })).toBeVisible();
    expect(within(card).getByText("QA-1042")).toBeVisible();
    expect(within(card).getByText(/Pickup .* late/)).toBeVisible();
    const progress = within(card).getByRole("list", { name: "Stage progress" });
    expect(
      within(progress).getByText("Checked In / Intake, Previously reached"),
    ).toBeInTheDocument();
    expect(within(progress).getByText("Digital Inspection (DVI), Skipped")).toBeInTheDocument();
    expect(within(progress).getByText("Vehicle Ready, Inactive")).toBeInTheDocument();
    expect(progress.querySelector("[aria-current=step]")).toHaveTextContent("Current stage");
    expect(progress.querySelectorAll(".board-stage-arrow")).toHaveLength(5);
    const intake = within(progress).getByRole("button", { name: /Checked In/ });
    expect(intake).toBeEnabled();
    expect(within(progress).getByRole("button", { name: /Quality Control/ })).toBeDisabled();
    expect(board.getByText("3 active")).toBeVisible();
    expect(pickupSort).toHaveAttribute("aria-pressed", "true");
    expect(main.querySelector("article")).toBe(card);
    fireEvent.click(pickupSort);
    expect(main.querySelector("article")).not.toBe(card);
    fireEvent.click(pickupSort);
    expect(pickupSort).toHaveAttribute("aria-pressed", "true");
    expect(main.querySelector("article")).toBe(card);
    for (const width of [320, 393, 768, 1440]) {
      await page.viewport(width, 900);
      expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth + 1);
      expect(checkIn).toBeVisible();
      expect(checkIn.offsetHeight).toBeGreaterThanOrEqual(44);
      const visibleCard = board
        .getByRole("heading", { name: "2023 Toyota Corolla" })
        .closest("article")!;
      const visibleProgress = within(visibleCard).getByRole("list", { name: "Stage progress" });
      const arrows = Array.from(visibleProgress.querySelectorAll("button"));
      expect(new Set(arrows.map((arrow) => arrow.getBoundingClientRect().top)).size).toBe(1);
      if (width === 320)
        expect(visibleProgress.scrollWidth).toBeGreaterThan(visibleProgress.clientWidth);
      expect(within(visibleCard).queryByRole("button", { name: "Move RO 1042" })).toBeNull();
      const openQc = within(visibleCard).getByText("Open QC");
      expect(getComputedStyle(visibleCard).paddingTop).toBe(width < 640 ? "12px" : "16px");
      expect(getComputedStyle(visibleCard).boxShadow).toBe("none");
      expect(arrows[0]!.offsetHeight).toBeGreaterThanOrEqual(44);
      expect(openQc.offsetHeight).toBeGreaterThanOrEqual(44);
      expect(visibleCard.getBoundingClientRect().top).toBeLessThan(650);
      expect(board.getByLabelText("Wait type")).toBeVisible();
      fireEvent.change(stage, { target: { value: "intake" } });
      expect(board.getByText("0 matching")).toBeVisible();
      expect(board.getByText("No repair orders in this stage")).toBeVisible();
      fireEvent.change(stage, { target: { value: "quality" } });
      expect(board.getByText("2 matching")).toBeVisible();
      expect(board.getByRole("heading", { name: "2023 Toyota Corolla" })).toBeVisible();
      fireEvent.change(stage, { target: { value: "" } });
    }
    const latestCard = board
      .getByRole("heading", { name: "2023 Toyota Corolla" })
      .closest("article")!;
    const latestProgress = within(latestCard).getByRole("list", { name: "Stage progress" });
    vi.mocked(transitionOrder).mockClear();
    fireEvent.click(within(latestProgress).getByRole("button", { name: /Vehicle Ready/ }));
    const dialog = await within(document.body).findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Move to Vehicle Ready" })).toBeDisabled();
    expect(within(dialog).getByText(/Quality control passed/)).toBeVisible();
    expect(transitionOrder).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    vi.mocked(transitionOrder).mockResolvedValueOnce({ ok: true });
    fireEvent.click(await within(latestProgress).findByRole("button", { name: /Checked In/ }));
    await waitFor(() =>
      expect(transitionOrder).toHaveBeenCalledWith({
        data: expect.objectContaining({ orderId: "repair-order", statusId: "intake" }),
      }),
    );
  } finally {
    boardData.populated = false;
  }
});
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
  it(name + " has no axe accessibility violations in any app theme", async () => {
    boardData.populated = route === Board;
    const Screen = route.options.component as ComponentType;
    const { container } = render(
      <div className="workshop">
        <main>
          <Screen />
        </main>
      </div>,
    );
    const root = document.documentElement;
    const previousTheme = root.getAttribute("data-theme");
    const wasDark = root.classList.contains("dark");
    const wasLight = root.classList.contains("light");
    const motionOverride = document.createElement("style");
    motionOverride.textContent =
      ".axe-audit *, .axe-audit *::before, .axe-audit *::after { animation: none !important; transition: none !important; }";
    document.head.append(motionOverride);
    root.classList.add("axe-audit");
    try {
      for (const theme of [
        "daylight-clean",
        "precision-dark",
        "midnight-navy",
        "cyber-matrix",
        "stealth-titanium",
      ]) {
        root.dataset.theme = theme;
        root.classList.toggle("dark", theme !== "daylight-clean");
        root.classList.toggle("light", theme === "daylight-clean");
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        const results = await axe.run(container);
        expect(
          results.violations.map(({ id, help, nodes }) => ({
            id,
            help,
            nodes: nodes.map(({ target, html, failureSummary }) => ({
              target,
              html,
              failureSummary,
            })),
          })),
          name + " / " + theme,
        ).toEqual([]);
      }
    } finally {
      boardData.populated = false;
      root.classList.remove("axe-audit");
      motionOverride.remove();
      if (previousTheme) root.dataset.theme = previousTheme;
      else root.removeAttribute("data-theme");
      root.classList.toggle("dark", wasDark);
      root.classList.toggle("light", wasLight);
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

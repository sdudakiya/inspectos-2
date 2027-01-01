import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Route } from "@/routes/offline-recovery";

const state = vi.hoisted(() => ({
  user: "first" as string | undefined,
  path: "/app/11111111-1111-4111-8111-111111111111/board",
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => ({ returnTo: state.path }),
  }),
}));
vi.mock("@/components/Brand", () => ({ Brand: () => null }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ session: state.user ? { user: { id: state.user } } : null }),
}));
vi.mock("@/lib/offline-board", () => ({
  readOfflineBoardSnapshot: async () => ({ shopName: "First workshop", fetchedAt: 1, orders: [] }),
}));
vi.mock("@/lib/offline-inspections", () => ({
  pendingForUser: (id: string) =>
    id === "first"
      ? Promise.resolve([{ id: "job", title: "First user's repair", kind: "finding" }])
      : new Promise(() => {}),
}));

it("clears the board on workspace exit and queued work immediately on account change", async () => {
  const Recovery = Route.options.component!;
  const view = render(<Recovery />);
  expect(await screen.findByText(/Recent repair orders from First workshop/)).toBeVisible();
  expect(await screen.findByText("First user's repair")).toBeVisible();
  state.path = "/";
  view.rerender(<Recovery />);
  expect(screen.queryByText(/Recent repair orders from First workshop/)).toBeNull();
  expect(await screen.findByText("First user's repair")).toBeVisible();
  state.user = "second";
  view.rerender(<Recovery />);
  expect(screen.queryByText("First user's repair")).toBeNull();
});

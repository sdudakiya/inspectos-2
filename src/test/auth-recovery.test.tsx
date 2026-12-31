import { it, vi, expect, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/lib/auth";
import { useAuth } from "@/lib/auth-context";
const fixture = vi.hoisted(() => ({ failed: "" }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "staff" } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    rpc: async (name: string) =>
      fixture.failed === name
        ? { error: new Error("offline") }
        : {
            data:
              name === "current_shop_id"
                ? "shop"
                : name === "workspace_role"
                  ? "owner"
                  : ["board.view"],
          },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            fixture.failed === table
              ? { error: new Error("offline") }
              : { data: { id: "shop", shop_id: "shop", role: "owner" } },
        }),
      }),
    }),
  },
}));
function Destination() {
  const { loading, me } = useAuth();
  return <p>{loading ? "Loading" : me?.shop ? "Board" : "Customer"}</p>;
}
function RecoveryDestination() {
  const { loading, me, session } = useAuth();
  return (
    <p>
      {loading
        ? "Loading"
        : session && !me
          ? "Session restored for offline recovery"
          : "Not signed in"}
    </p>
  );
}
afterEach(() => {
  window.history.replaceState(null, "", "/");
  fixture.failed = "";
});
it.each(["profiles", "shops", "workspace_role", "my_permissions", "current_shop_id"])(
  "35 failed %s lookup offers retry without customer routing",
  async (table) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fixture.failed = table;
      render(
        <QueryClientProvider client={new QueryClient()}>
          <AuthProvider>
            <Destination />
          </AuthProvider>
        </QueryClientProvider>,
      );
      expect(await screen.findByRole("alert")).toHaveTextContent("membership");
      expect(screen.queryByText("Customer")).toBeNull();
      fixture.failed = "";
      fireEvent.click(screen.getByText("Retry"));
      expect(await screen.findByText("Board")).toBeVisible();
    } finally {
      log.mockRestore();
    }
  },
);

it("restores signed-in shop membership automatically on reconnect", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    fixture.failed = "current_shop_id";
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <Destination />
        </AuthProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("membership");

    fixture.failed = "";
    fireEvent(window, new Event("online"));

    expect(await screen.findByText("Board")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    fixture.failed = "";
    log.mockRestore();
  }
});

it("keeps the data-free recovery route available when offline shop verification fails", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    window.history.replaceState(null, "", "/offline-recovery?offline=true");
    fixture.failed = "current_shop_id";
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <RecoveryDestination />
        </AuthProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Session restored for offline recovery")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    log.mockRestore();
  }
});

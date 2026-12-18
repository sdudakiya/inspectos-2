import { it, vi, expect } from "vitest";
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
it.each(["profiles", "shops", "user_roles"])(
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

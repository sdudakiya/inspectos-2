import { commands } from "vitest/browser";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react/pure";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Admin } from "@/components/admin/Admin";
const state = vi.hoisted(() => ({ path: "/admin", user: "" }));
vi.mock("@tanstack/react-router", () => ({ useLocation: () => state.path }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    session: { user: { id: state.user } },
    me: { email: "manager@example.invalid" },
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async (name: string, params: Record<string, string> = {}) => {
      const cmd =
        name === "my_workspaces"
          ? "workspaces"
          : name === "admin_read"
            ? "adminRead"
            : "adminChange";
      const data = await commands.workshop(cmd, {
        user: state.user,
        section: params.section ?? "",
        target: params.target ?? "",
        name: params.action_name ?? "",
        payload: JSON.stringify(params.payload ?? {}),
      });
      return { data, error: null };
    },
  },
}));
beforeEach(async () => {
  state.user = (await commands.workshop("adminSetup", {})).user;
});
afterEach(cleanup);
function open(path: string) {
  state.path = path;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Admin />
    </QueryClientProvider>,
  );
}
it("loads real overview queries and the directory", async () => {
  open("/admin");
  await waitFor(() => expect(screen.getByText("Requires attention")).toBeVisible());
  cleanup();
  open("/admin/users");
  const email = await screen.findByText(state.user + "@example.invalid");
  await waitFor(() => expect(email).toBeVisible());
});
it("saves a global draft and loads its impact without publishing", async () => {
  open("/admin/access/roles");
  const control = await screen.findByRole("checkbox", { name: "technician View live board" });
  expect(control).toBeChecked();
  fireEvent.click(control);
  fireEvent.click(screen.getByText("Save draft"));
  await waitFor(() => expect(screen.getByText("Access impact")).toBeVisible(), { timeout: 5000 });
  expect(screen.getByText("Publish changes")).toBeDisabled();
  const saved = await commands.workshop("adminRead", { user: state.user, section: "permissions" });
  expect(saved.rules.roles.technician).toContain("board.view");
  expect(saved.draft.rules.roles.technician).not.toContain("board.view");
});

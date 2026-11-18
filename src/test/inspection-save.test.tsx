import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ me: { userId: "test-user" } }) }));
vi.mock("@/components/ro/PhotoMarkupDialog", () => ({ PhotoMarkupDialog: () => null }));
import { InspectionItem } from "@/components/ro/InspectionItem";
const item = {
  id: "10000000-0000-4000-8000-000000000011",
  shop_id: "shop",
  dvi_id: "inspection",
  category: "Brakes",
  title: "Front brakes",
  condition: "red",
  technician_notes: "Original note",
  estimated_cost: 100,
  customer_approved: null,
  created_at: "2026-11-17T08:00:00Z",
  updated_at: "2026-11-17T09:00:00Z",
  dvi_media: [],
};
beforeEach(() => rpc.mockReset());
describe("inspection save conflict protection", () => {
  it("keeps the editing base version when a realtime refresh arrives and retains edits after conflict", async () => {
    rpc.mockResolvedValue({
      error: { message: "STALE_VERSION", details: "Finding changed elsewhere" },
    });
    const props = {
      dviId: "inspection",
      shopId: "shop",
      category: "Brakes",
      title: "Front brakes",
      item,
      locked: false,
      onSaved: vi.fn(),
      onPendingChange: vi.fn(),
    };
    const { rerender } = render(<InspectionItem {...props} />);
    fireEvent.change(screen.getByPlaceholderText("Notes for the customer"), {
      target: { value: "My unsaved note" },
    });
    rerender(
      <InspectionItem
        {...props}
        item={{
          ...item,
          technician_notes: "Another technician's note",
          updated_at: "2026-11-17T09:05:00Z",
        }}
      />,
    );
    expect(screen.getByPlaceholderText("Notes for the customer")).toHaveValue("My unsaved note");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "save_dvi_item",
        expect.objectContaining({
          p_notes: "My unsaved note",
          p_expected_updated_at: item.updated_at,
        }),
      ),
    );
    expect(await screen.findByText(/Currently saved notes: Another technician/)).toBeVisible();
    expect(screen.getByPlaceholderText("Notes for the customer")).toHaveValue("My unsaved note");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    rpc.mockResolvedValue({ error: null });
    fireEvent.click(screen.getByRole("button", { name: "Keep my edits after review" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenLastCalledWith(
        "save_dvi_item",
        expect.objectContaining({ p_expected_updated_at: "2026-11-17T09:05:00Z" }),
      ),
    );
    expect(await screen.findByText("Saved", { exact: true })).toBeVisible();
  });
});

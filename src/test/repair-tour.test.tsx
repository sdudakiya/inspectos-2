import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { RepairTour } from "@/components/landing/RepairTour";

it("connects each role in the sample job and supports jumping back", () => {
  render(<RepairTour />);
  const steps = within(screen.getByRole("group", { name: "Sample brake repair" }));
  expect(screen.getByRole("button", { name: "Previous role" })).toBeDisabled();
  for (const role of [
    "Technician",
    "Car owner",
    "Parts specialist",
    "Quality control",
    "Workshop owner",
    "Start again",
  ]) {
    fireEvent.click(screen.getAllByRole("button", { name: role }).at(-1)!);
    expect(steps.getByRole("button", { pressed: true })).toHaveAccessibleName(
      role === "Start again" ? "Service advisor" : role,
    );
  }
  fireEvent.click(steps.getByRole("button", { name: "Quality control" }));
  fireEvent.click(screen.getByRole("button", { name: "Previous role" }));
  expect(steps.getByRole("button", { pressed: true })).toHaveAccessibleName("Parts specialist");
});

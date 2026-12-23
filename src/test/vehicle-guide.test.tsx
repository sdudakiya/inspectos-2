import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VehicleGuide } from "@/components/ro/VehicleGuide";

afterEach(cleanup);
const steps = [
  { category: "Brakes", title: "Rear brake pads", checked: true },
  { category: "Other", title: "Owner request", checked: false },
];
it("shows the current area and saved progress without changing an inspection", () => {
  const onSelect = vi.fn();
  render(<VehicleGuide steps={steps} index={0} onSelect={onSelect} />);
  expect(screen.getByRole("img")).toHaveAccessibleName(/rear wheels/i);
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "1");
  expect(screen.getByRole("button", { name: "Previous check" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Next check" }));
  expect(onSelect).toHaveBeenCalledWith(1);
});
it("leaves unmapped checks unmarked and allows direct navigation", () => {
  const onSelect = vi.fn();
  render(<VehicleGuide steps={steps} index={1} onSelect={onSelect} />);
  expect(screen.getByRole("img")).toHaveAccessibleName("Top view of vehicle");
  expect(screen.getByRole("button", { name: "Next check" })).toBeDisabled();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "0" } });
  expect(onSelect).toHaveBeenCalledWith(0);
});

it("skips completed checks and wraps to the first unanswered check", () => {
  const onSelect = vi.fn();
  render(<VehicleGuide steps={[...steps, steps[0]!]} index={2} onSelect={onSelect} />);
  fireEvent.click(screen.getByRole("button", { name: "Next unchecked item" }));
  expect(onSelect).toHaveBeenCalledWith(1);
});

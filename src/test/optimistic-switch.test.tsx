import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { toast } from "sonner";
import { OptimisticSwitch } from "@/components/ui/OptimisticSwitch";
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

it("previews the change, blocks duplicate saves, restores a rejected switch and allows a retry", async () => {
  let reject!: () => void;
  const write = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        }),
    )
    .mockResolvedValue(undefined);
  function Settings() {
    const [active, setActive] = useState(false);
    return (
      <OptimisticSwitch
        label="Needs QC"
        checked={active}
        save={async (value) => {
          await write(value);
          setActive(value);
        }}
      />
    );
  }
  render(<Settings />);
  const button = screen.getByRole("switch", { name: "Needs QC" });
  fireEvent.click(button);
  expect(button).toBeChecked();
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(write).toHaveBeenCalledTimes(1);
  await act(async () => reject());
  expect(button).not.toBeChecked();
  expect(button).toBeEnabled();
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Needs QC.*reset/));
  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).toBeChecked();
  expect(button).toBeEnabled();
});

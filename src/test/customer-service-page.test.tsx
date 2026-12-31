import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CustomerServicePage } from "@/components/portal/CustomerServicePage";
import { serviceRecord } from "./fixtures/service-record";
import { APPROVAL_CONSENT } from "@/lib/portal";
const setup = (data = serviceRecord) => {
  const onAuthorize = vi.fn().mockResolvedValue({ ok: true });
  const props = { data, refreshing: false, refreshError: false, onRefresh: vi.fn(), onAuthorize };
  return { ...render(<CustomerServicePage {...props} />), props, onAuthorize };
};
describe("customer choices and durable service record", () => {
  it("requires every explicit decision, typed signature and consent before submitting the exact displayed version", async () => {
    const { onAuthorize } = setup();
    const submit = screen.getByRole("button", { name: "Confirm & Authorize Selected Work" });
    expect(submit).toBeDisabled();
    expect(screen.getByRole("button", { name: "Approve Front brakes" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Decline Rear tire" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.change(screen.getByLabelText("Type your full name to sign electronically"), {
      target: { value: "Asha Kumar" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Approve Front brakes" }));
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Decline Rear tire" }));
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() =>
      expect(onAuthorize).toHaveBeenCalledWith({
        inspectionId: serviceRecord.inspectionId,
        decisions: [
          { itemId: serviceRecord.items[0]!.id, approved: true },
          { itemId: serviceRecord.items[1]!.id, approved: false },
        ],
        signatureDataUrl: "typed:Asha Kumar",
        consentText: APPROVAL_CONSENT,
      }),
    );
    expect(await screen.findByText("Your decisions are recorded")).toBeVisible();
    expect(screen.getByText("Your decisions are recorded").closest("[role=status]")).toHaveFocus();
  });
  it("preserves choices on progress refresh, but resets consent when a different estimate version arrives", () => {
    const { rerender, props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Approve Front brakes" }));
    fireEvent.change(screen.getByLabelText("Type your full name to sign electronically"), {
      target: { value: "Asha Kumar" },
    });
    rerender(
      <CustomerServicePage {...props} data={{ ...serviceRecord, status: "Waiting for parts" }} />,
    );
    expect(screen.getByRole("button", { name: "Approve Front brakes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Type your full name to sign electronically")).toHaveValue(
      "Asha Kumar",
    );
    rerender(
      <CustomerServicePage
        {...props}
        data={{
          ...serviceRecord,
          inspectionId: "20000000-0000-4000-8000-000000000001",
          version: 2,
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Approve Front brakes" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByLabelText("Type your full name to sign electronically")).toHaveValue("");
  });
  it("reconstructs approved and declined labels and acknowledgment after a reload", () => {
    setup({
      ...serviceRecord,
      authorizedAt: "2026-11-17T10:30:00Z",
      acknowledgedAt: "2026-11-17T10:35:00Z",
      consent: APPROVAL_CONSENT,
      items: serviceRecord.items.map((item, index) => ({
        ...item,
        customerApproved: index === 0 ? true : index === 1 ? false : null,
      })),
    });
    expect(screen.getByText("Approved for repair", { exact: true })).toBeVisible();
    expect(screen.getByText("Declined by customer", { exact: true })).toBeVisible();
    expect(screen.getByText(/Shop acknowledged/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm & Authorize Selected Work" })).toBeNull();
    expect(within(screen.getByRole("status")).getByText("₹1,250.00")).toBeVisible();
  });
  it("shows healthy findings, photo failures and pending revisions without allowing stale approval", () => {
    setup({ ...serviceRecord, revisionPending: true });
    expect(screen.getByText("Level and condition look good.")).toBeVisible();
    expect(screen.getByText(/Photo unavailable/)).toBeVisible();
    expect(screen.getByText(/shop is preparing an estimate/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm & Authorize Selected Work" })).toBeNull();
  });
});

it("navigates remaining choices and review without submitting", () => {
  const { onAuthorize } = setup();
  const next = screen.getByRole("article", { name: "Rear tire" });
  const review = screen.getByRole("region", { name: "Review and authorize" });
  next.scrollIntoView = review.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole("button", { name: "Approve Front brakes" }));
  expect(screen.getByText("1 of 2 reviewed")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Next choice" }));
  expect(next).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Decline Rear tire" }));
  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  expect(review).toHaveFocus();
  expect(onAuthorize).not.toHaveBeenCalled();
});

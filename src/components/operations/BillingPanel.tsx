import { LoadingRows } from "@/components/ui/skeleton";
import { useRuntime } from "@/lib/admin";
import { useServiceTotals } from "@/lib/use-service-totals";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { operationsQuery, cents, isMoneyAmount, type Row } from "@/lib/operations";
import type { BoardOrder } from "@/lib/shop-data";
import { formatMoney } from "@/lib/locale";
import { Button } from "@/components/ui/button";
import { ActionButton, Field, Panel, inputClass } from "./ActionForm";

type Line = { description: string; quantity: number; unitCents: number };
export function BillingPanel({ order }: { order: BoardOrder }) {
  const { me, can } = useAuth();
  const enabled = useRuntime().data?.features?.billing !== false;
  const totals = useServiceTotals(order);
  const currency = totals.data?.entryCurrency;
  const invoices = useQuery(
    operationsQuery("invoices", can("reports.shop") ? me?.shop?.id : undefined, order.id!),
  );
  const payments = useQuery(
    operationsQuery("payment_records", can("reports.shop") ? me?.shop?.id : undefined, order.id!),
  );
  const attempts = useQuery(
    operationsQuery("payment_attempts", can("reports.shop") ? me?.shop?.id : undefined, order.id!),
  );
  const [customNumber, setNumber] = useState<string>();
  const usedNumbers = new Set(invoices.data?.map((invoice) => invoice.number));
  const base = `INV-${order.ro_number}`;
  let suggested = base;
  for (let suffix = 2; usedNumbers.has(suggested); suffix++) suggested = `${base}-${suffix}`;
  const number = customNumber ?? suggested;
  const duplicate = usedNumbers.has(number.trim());
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("");
  const [tax, setTax] = useState("0");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const money = (n: number, code = currency) => formatMoney(n, code, me?.shop?.locale);
  if (!can("reports.shop")) return <p>You need shop reporting permission to access billing.</p>;
  const validTax = isMoneyAmount(tax);
  return (
    <div className="space-y-6">
      <Panel
        title="Invoices & manual payments"
        description="Record money collected outside the app. Entries do not charge a card or move funds. Refund entries record refunds you have already made."
      >
        {(invoices.isError || payments.isError || attempts.isError) && (
          <p role="alert">
            Billing could not be loaded.{" "}
            <button
              className="underline"
              onClick={() => {
                void invoices.refetch();
                void payments.refetch();
                void attempts.refetch();
              }}
            >
              Retry
            </button>
          </p>
        )}
        {(invoices.isPending || payments.isPending || attempts.isPending) && (
          <LoadingRows label="Loading invoices and payments" count={1} />
        )}
        {invoices.data?.map((invoice) => (
          <Invoice
            key={invoice.id}
            invoice={invoice}
            paymentsReady={payments.isSuccess && attempts.isSuccess}
            payments={payments.data?.filter((p) => p.invoice_id === invoice.id) ?? []}
            attempts={attempts.data?.filter((p) => p.invoice_id === invoice.id) ?? []}
            money={(n) => money(n, invoice.currency)}
          />
        ))}
        {!invoices.data?.length && invoices.isSuccess && (
          <p className="text-sm text-muted-foreground">
            No invoice issued for this service.{" "}
            {enabled
              ? "Create one below when the bill is ready."
              : "Contact your shop manager about billing."}
          </p>
        )}
      </Panel>
      {!enabled && <p>New invoices are disabled for this workshop.</p>}
      {enabled &&
        !invoices.isPending &&
        !invoices.isError &&
        !invoices.data?.some((i) => i.state === "issued") &&
        (totals.isError ? (
          <p role="alert">
            Currency unavailable. <button onClick={() => void totals.refetch()}>Retry</button>
          </p>
        ) : !currency ? (
          totals.isPending ? (
            <LoadingRows label="Loading invoice form" variant="form" />
          ) : (
            <p>Set the shop currency before invoicing.</p>
          )
        ) : (
          <Panel
            title="Create an itemized invoice"
            description="Issued invoices preserve their line items. To correct one, refund recorded payments, void it and issue a new invoice number."
          >
            <Field label="Invoice number">
              <input
                className={inputClass}
                value={number}
                aria-invalid={duplicate}
                maxLength={100}
                onChange={(e) => setNumber(e.target.value)}
              />
            </Field>
            {duplicate && (
              <p role="alert">
                This invoice number was already used on this order. Enter a new number.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Description">
                <input
                  className={inputClass}
                  value={description}
                  maxLength={200}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
              <Field label="Quantity">
                <input
                  className={inputClass}
                  type="number"
                  min={1}
                  max={10000}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </Field>
              <Field label="Unit amount">
                <input
                  className={inputClass}
                  inputMode="decimal"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                />
              </Field>
            </div>
            <Button
              variant="secondary"
              disabled={
                !description.trim() ||
                !isMoneyAmount(unit) ||
                !Number.isInteger(Number(quantity)) ||
                Number(quantity) < 1 ||
                Number(quantity) > 10000
              }
              onClick={() => {
                setLines([
                  ...lines,
                  { description, quantity: Number(quantity), unitCents: cents(unit) },
                ]);
                setDescription("");
                setUnit("");
              }}
            >
              Add line
            </Button>
            {!lines.length && (
              <p className="text-sm text-muted-foreground">
                Enter an item above and select Add line to include it in the total and enable
                issuing.
              </p>
            )}
            {!!lines.length && (description.trim() || unit.trim()) && (
              <p className="text-sm text-muted-foreground">
                Select Add line to include the item you are editing before issuing.
              </p>
            )}
            <ol className="space-y-2">
              {lines.map((line, index) => (
                <li key={index} className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    {line.description} · {line.quantity} × {money(line.unitCents)}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setLines(lines.filter((_, i) => i !== index))}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ol>
            <Field label="Tax amount">
              <input
                className={inputClass}
                inputMode="decimal"
                value={tax}
                onChange={(e) => setTax(e.target.value)}
              />
            </Field>
            <Field label="Invoice / difference explanation">
              <textarea
                className={inputClass}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
            <p className="flex flex-wrap items-baseline justify-between gap-3 border-t pt-3 text-base font-bold tabular-nums">
              Invoice total{" "}
              <span className="text-2xl">
                {money(
                  lines.reduce((sum, l) => sum + l.quantity * l.unitCents, 0) +
                    (validTax ? cents(tax) : 0),
                )}
              </span>
            </p>
            <ActionButton
              primary
              action="invoice"
              orderId={order.id}
              data={{
                expectedCurrency: currency,
                number: number.trim(),
                lines,
                taxCents: validTax ? cents(tax) : 0,
                note,
              }}
              disabled={
                !lines.length ||
                !!description.trim() ||
                !!unit.trim() ||
                duplicate ||
                !number.trim() ||
                note.trim().length < 3 ||
                !validTax ||
                !currency ||
                totals.isFetching
              }
              onDone={() => {
                setLines([]);
                setNumber(undefined);
                setTax("0");
                setNote("");
              }}
            >
              Issue invoice
            </ActionButton>
          </Panel>
        ))}
    </div>
  );
}
function Invoice({
  invoice,
  payments,
  attempts,
  paymentsReady,
  money,
}: {
  invoice: Row<"invoices">;
  paymentsReady: boolean;
  payments: Row<"payment_records">[];
  attempts: Row<"payment_attempts">[];
  money: (value: number) => string;
}) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [kind, setKind] = useState("payment");
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const latestDraft = useRef(requestId);
  function editDraft() {
    latestDraft.current = crypto.randomUUID();
    setRequestId(latestDraft.current);
  }
  const net = payments.reduce(
    (sum, p) => sum + (p.kind === "payment" ? p.amount_cents : -p.amount_cents),
    0,
  );
  const valid = isMoneyAmount(amount);
  const lines = invoice.lines as unknown as Line[];
  return (
    <article className="space-y-4 border-t pt-4">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-bold">
          {invoice.number} · {invoice.currency}
        </h3>
        <span className="text-sm capitalize">{invoice.state}</span>
      </div>
      <ul className="space-y-1 text-sm">
        {lines.map((l, i) => (
          <li key={i}>
            {l.description} · {l.quantity} × {money(l.unitCents)}
          </li>
        ))}
      </ul>
      <p className="text-sm">
        Subtotal {money(invoice.subtotal_cents)} · Tax {money(invoice.tax_cents)}
      </p>
      <p className="font-semibold">
        Total {money(invoice.total_cents)}
        {paymentsReady && (
          <>
            {" "}
            · Net collected {money(net)} ·{" "}
            {invoice.state === "void"
              ? "Nothing due"
              : `Balance ${money(invoice.total_cents - net)}`}
          </>
        )}
      </p>
      <p className="text-sm text-muted-foreground">{invoice.note}</p>
      <ol className="space-y-1 text-sm">
        {payments.map((p) => (
          <li key={p.id}>
            {new Date(p.created_at).toLocaleString()} · {p.kind} · {money(p.amount_cents)} ·{" "}
            {p.method} · {p.reference}
          </li>
        ))}
      </ol>
      {!!attempts.length && (
        <section aria-label="Failed payment attempts" className="space-y-1">
          <h4 className="text-sm font-semibold">Failed payment attempts</h4>
          <ol className="space-y-1 text-sm">
            {attempts.map((attempt) => (
              <li key={attempt.id}>
                {new Date(attempt.created_at).toLocaleString()} · {money(attempt.amount_cents)} ·{" "}
                {attempt.method} · {attempt.failure_reason}
                {attempt.reference ? ` · ${attempt.reference}` : ""}
              </li>
            ))}
          </ol>
        </section>
      )}
      {paymentsReady && invoice.state === "issued" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Record type">
              <select
                className={inputClass}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  editDraft();
                }}
              >
                <option value="payment">Payment received</option>
                <option value="refund">Refund made</option>
                <option value="failed">Failed attempt</option>
              </select>
            </Field>
            <Field label="Amount">
              <input
                className={inputClass}
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  editDraft();
                }}
              />
            </Field>
            <Field label="Method">
              <select
                className={inputClass}
                value={method}
                onChange={(e) => {
                  setMethod(e.target.value);
                  editDraft();
                }}
              >
                {["cash", "card", "bank", "upi", "other"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field
              label={
                kind === "failed"
                  ? "Attempt / processor reference (optional)"
                  : "Receipt / bank reference"
              }
            >
              <input
                className={inputClass}
                value={reference}
                maxLength={200}
                onChange={(e) => {
                  setReference(e.target.value);
                  editDraft();
                }}
              />
            </Field>
            {kind === "failed" && (
              <Field label="Failure reason">
                <textarea
                  className={inputClass}
                  value={reason}
                  maxLength={1000}
                  onChange={(e) => {
                    setReason(e.target.value);
                    editDraft();
                  }}
                />
              </Field>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            <ActionButton
              action={kind === "failed" ? "payment_failed" : kind}
              orderId={invoice.repair_order_id}
              data={{
                invoiceId: invoice.id,
                amountCents: valid ? cents(amount) : 0,
                method,
                reference,
                reason,
                requestId,
              }}
              disabled={
                !valid ||
                Number(amount) <= 0 ||
                (kind === "failed"
                  ? reason.trim().length < 3 || cents(amount) > invoice.total_cents - net
                  : !reference.trim())
              }
              onDone={() => {
                if (latestDraft.current !== requestId) return;
                setAmount("");
                setReference("");
                setReason("");
                editDraft();
              }}
            >
              Record {kind}
            </ActionButton>
            <ActionButton
              action="invoice_void"
              orderId={invoice.repair_order_id}
              data={{ invoiceId: invoice.id }}
              disabled={net !== 0}
            >
              Void invoice
            </ActionButton>
          </div>
        </>
      )}
    </article>
  );
}

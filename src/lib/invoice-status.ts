export function invoiceStatus(invoices: readonly { state: string }[]) {
  if (invoices.some((invoice) => invoice.state === "issued")) return "Issued";
  return invoices.some((invoice) => invoice.state === "void") ? "Voided" : "Pending";
}

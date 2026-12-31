import { formatMoney, formatShopDate } from "./locale";
import type { PortalPayload, PortalVersion } from "./portal";

const escape = (value: string | number | null | undefined) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
/** Render an export with no portal credential or application controls. */
export function serviceReportHtml(data: PortalPayload, version?: PortalVersion): string {
  const items = version?.items ?? data.items;
  const approvedAt = version ? version.authorizedAt : data.authorizedAt;
  const money = (cents: number) =>
    formatMoney(
      cents,
      version?.currency ?? data.shop.currency,
      version?.locale ?? data.shop.locale,
    );
  const date = (value: string) =>
    formatShopDate(value, data.shop.timezone, version?.locale ?? data.shop.locale);
  const title =
    !version && data.isComplete
      ? "Completed service report"
      : approvedAt
        ? "Inspection and approval receipt"
        : "Inspection and estimate";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${escape(title)} - ${escape(data.roNumber)}</title><style>
    @page{size:A4;margin:18mm}*{box-sizing:border-box}body{font:14px/1.5 system-ui,sans-serif;color:#182333;max-width:760px;margin:24px auto;padding:0 20px}h1{font-size:28px;margin:8px 0}h2{font-size:19px;margin-top:25px}h3{font-size:16px;margin:0}.muted{color:#526273;font-size:12px}.finding{border:1px solid #cbd5e1;border-radius:6px;padding:14px;margin:12px 0;break-inside:avoid}.row{display:flex;justify-content:space-between;gap:15px}.photos{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.photos img{max-width:210px;max-height:180px;object-fit:contain}p{white-space:pre-wrap;overflow-wrap:anywhere}.button{padding:12px 18px;background:#163f3c;color:white;border:0;border-radius:5px;cursor:pointer}.print-note{padding:12px;background:#e8f1ef;margin-bottom:24px}@media print{.print-note{display:none}body{margin:0;padding:0;max-width:none}a{color:inherit;text-decoration:none}}
    </style></head><body><div class="print-note"><button class="button" id="print-report">Print / Save as PDF</button><p class="muted">Choose “Save as PDF” in your browser's print destination. Wait for photos to load before saving.</p></div>
    <p class="muted">${escape(data.shop.name)}${data.shop.phone ? ` · ${escape(data.shop.phone)}` : ""}</p><h1>${escape(title)}</h1><p>${escape(data.customerName)} · ${escape(data.vehicle)}<br>Service record #${escape(data.roNumber)} · Estimate version ${escape(version?.version ?? data.version ?? "—")}</p>
    <p>Status: ${escape(data.status)}${data.eta ? `<br>Estimated ready: ${escape(date(data.eta))}` : ""}</p>
    ${approvedAt ? `<p>Customer decisions recorded: ${escape(date(approvedAt))}<br>Approved estimate: ${escape(money(items.reduce((sum, item) => sum + (item.customerApproved ? (item.estimatedCostCents ?? 0) : 0), 0)))}</p>` : "<p>This estimate has not been authorized.</p>"}
    ${(version ? version.revisionNote : data.revisionNote) ? `<p>Revision: ${escape(version ? version.revisionNote : data.revisionNote)}</p>` : ""}
    ${!version && (data.totals.performedCents !== null || data.totals.invoicedCents !== null) ? `<h2>Work and invoice totals</h2><p>Completed work recorded: ${data.totals.performedCents === null ? "Not recorded" : escape(formatMoney(data.totals.performedCents, data.totals.currency, data.shop.locale))}<br>Invoice total recorded: ${data.totals.invoicedCents === null ? "Not recorded" : escape(formatMoney(data.totals.invoicedCents, data.totals.currency, data.shop.locale))}</p>` : ""}
    <h2>Findings and decisions</h2>${items
      .map(
        (item) =>
          `<article class="finding"><div class="row"><h3>${escape(item.title)}</h3><span>${item.condition === "green" || item.estimatedCostCents === null ? "" : escape(money(item.estimatedCostCents))}</span></div><p class="muted">${escape(item.category)} · ${item.condition === "green" ? "Looks good" : item.condition === "red" ? "Needs attention now" : "Recommended soon"}</p>${item.notes ? `<p>${escape(item.notes)}</p>` : ""}${item.condition !== "green" ? `<p><strong>${item.customerApproved === true ? "Approved" : item.customerApproved === false ? "Declined" : "Not authorized"}</strong></p>` : ""}<div class="photos">${item.media
            .filter((m) => m.type === "image")
            .map((m) =>
              m.url
                ? `<img src="${escape(m.url)}" alt="${escape(item.title)}">`
                : '<p class="muted">Photo unavailable at export time.</p>',
            )
            .join("")}</div></article>`,
      )
      .join("")}
    ${(version ? version.consent : data.consent) ? `<h2>Recorded consent</h2><p>${escape(version ? version.consent : data.consent)}</p>` : ""}
    ${!version && data.timeline.length ? `<h2>Service timeline</h2>${data.timeline.map((event) => `<p><span class="muted">${escape(date(event.at))} · ${escape(event.kind)}</span><br>${escape(event.message)}</p>`).join("")}` : ""}
    ${!version && data.documents.length ? `<h2>Documents on record</h2>${data.documents.map((document) => `<p>${escape(document.title)} · v${document.version} · ${escape(document.purpose)}</p>`).join("")}` : ""}
    <p class="muted">Exported ${escape(date(new Date().toISOString()))}. Estimates and approvals are not invoices. Photo originals and document files remain available through your service page while access is active.</p></body></html>`;
}
export function printServiceReport(data: PortalPayload, version?: PortalVersion) {
  const report = window.open("", "_blank");
  if (!report) throw new Error("Allow a new tab to open the report, then try again.");
  report.opener = null;
  report.document.write(serviceReportHtml(data, version));
  report.document.close();
  report.document.getElementById("print-report")?.addEventListener("click", () => report.print());
}

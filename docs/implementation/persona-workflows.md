# Persona workflows release — 18 November 2026

This release implements the persona/journey improvements discussed in the application review. Payment handling is **manual records only**, per the owner's decision. Branch creation and switching are included. Existing published estimates and pushed Git history are preserved.

## What each persona can now do

- **Service advisor:** use Work → Inspection & approvals to review submitted inspections and acknowledge customer decisions; use Schedule for bookings, arrivals, cancellations, no-shows, rescheduling and collection; use Work → Questions & feedback to find unanswered conversations; use each order's Follow-ups & questions tab for customer replies and scheduled contact work. Advisors retain operational and report access; shop/pipeline configuration is reserved for owners and MSO admins.
- **Technician:** use Work → My assigned work, then Repair work & QC to execute approved recommendations, record blockers, return completed tasks for rework, and start/stop their labor clock. Submission and advisor review are explicit inspection handoffs.
- **Parts specialist:** use Work → Parts blockers; request/order/backorder/receive/return parts in the order's Parts tab. Ordering records a PO reference. Received and returned requests with a SKU create stock movements. Work includes supplier creation and stock adjustments for opening balances, issues to repairs and count corrections.
- **Shop owner:** manage staff roles, cancel/resend pending invitations, configure scheduling capacity and collection hours, and view Reports. Each order has itemized invoices, an append-only manual payment/refund ledger and remaining balance.
- **MSO operator:** create a branch in Branches, switch active shop, configure/manage staff in each branch, and compare accessible branches in Reports. Branches share an organization but retain separate customer/order records and currencies. Owners become MSO operators when they create a branch. Explicit branch memberships determine access; a tenant ID supplied by a client grants no access.
- **Customer:** continue using a service link without signing in, ask questions/read shop replies, view itemized invoices and recorded balances, book or change collection for completed vehicles, submit feedback, and request replacement links. `/customer` offers a verified-email account to see visits across vehicles/shops whose customer record uses that email. Customer signup creates no staff profile or shop.

## Enforced handoffs

1. Record inspection findings and photos.
2. Submit inspection for advisor review.
3. Record advisor review. Editing any finding or photo invalidates submission/review.
4. Publish the immutable estimate and share its link. Publication creates an approval follow-up due in one day.
5. Customer approves/declines recommendations. Only approved recommendations create repair tasks. Decisions close approval follow-ups; declined work creates a 30-day follow-up.
6. Advisor acknowledges the recorded decisions.
7. Assigned technician/manager executes the approved tasks and records labor. Starting labor requires at least one approved recommendation in the latest acknowledged version, independently of the legacy optional DVI setting. Revisions never inherit approval.
8. Complete approved tasks and stop labor clocks before QC. Record checks and pass/fail; completed tasks can return for rework. Reopening a completed order resets QC. Running labor prevents archiving and branch switching.
9. Issue the itemized invoice and record externally collected payments/refunds. Issued invoices cannot have their totals changed through the legacy total editor. Refund all net collections before voiding/replacing an invoice.
10. Customer books collection in shop-local opening hours; completion schedules a feedback follow-up. Staff handle contact work through the existing manual WhatsApp flow.

## Offline inspection outbox

Opened inspections can queue finding edits and original/annotated photos in IndexedDB on the device. Failed network saves/uploads also offer an explicit queue action. The outbox is scoped to the signed-in account and shop. Sync is explicit and verifies that identity/shop still match. Optimistic finding versions are preserved; conflicts remain in the outbox with the local edits available to review. Pending outbox entries block publication in that browser. Photo retries use stable keys and metadata reconciliation.

This is an outbox for an already-open inspection, not a service-worker/PWA installation or a guarantee that the app can cold-start without connectivity. Browser storage removal removes unsynced data. A local outbox on another device cannot block another staff member publishing; that device's later sync will reject changes to published estimates and preserve its pending entry.

## Operational boundaries

- WhatsApp remains click-to-chat. Staff press Send. Follow-ups never manufacture a send, delivery, or read receipt.
- Payments/refunds are records of transactions already handled outside the app. There is no payment gateway or movement of funds.
- Invoices preserve descriptions, quantities, unit prices and an explicit tax amount; jurisdiction-specific tax calculation, accounting exports and fiscal invoicing integrations are not included.
- A PO reference identifies an order request. There is no electronic supplier ordering integration. Stock consumption/count corrections are explicit adjustments.
- Collection slots are 30 minutes, offered daily for the next seven days using shop hours/capacity. The Schedule screen uses the device timezone and labels it; the customer collection screen uses the shop timezone. Holiday and staff-shift calendars are not modeled.
- New-visit appointments can be booked before a customer/vehicle exists. Staff use normal Check in to create the repair order at arrival; collection appointments require an existing order. Check-in is not silently inferred from an arrival status.
- Reports keep currencies separate. Response rate includes both approvals and declines and is labeled accordingly; cycle time uses currently completed orders and their latest completion transition.
- Branch membership is explicit for the operator creating the branches. Cross-organization branch transfers, bulk staff transfers and centrally synchronized configuration templates are not included.
- Customer account access requires a verified email matching the customer record. A service token grants only its service record, never the entire customer's history.

## Deployment

1. Take the normal database backup and use a coordinated release window. Migration 0016 introduces required inspection review gates; older frontend versions cannot complete the new review handoff.
2. Apply `drizzle/migrations/0016_persona_workflows.sql` through the project's established migration workflow. Do not rewrite already-applied migration files or reset production data. The Drizzle journal includes the new migration.
3. Deploy the updated `customer-portal` Supabase function, including `_shared/customer-workflows.ts` and the updated staff invitation handler, when using the managed Cloud backend. The Node bridge now forwards `customer_workflow` actions.
4. Deploy the updated Node application with the existing server-only credentials or managed Cloud bridge secret. No new payment-provider credentials are needed.
5. In Supabase Auth, allow `/customer` alongside existing application redirect URLs and keep email confirmation enabled. Add the customer's own email at check-in or in the order's Follow-ups & questions → Customer account email panel for customer account history to match.
6. Review Settings → Shop: appointment capacity and collection opening/closing hours. The default is four concurrent appointments, collection 09:00–18:00 daily. Existing custom settings are retained.
7. Run the read-only deployment audit with `DEPLOY_DATABASE_URL` against the target database. The audit now includes the new privileged customer RPCs, workflow RLS tables, and function hashes.
8. Smoke-test an owner, advisor, technician, parts specialist and customer: submit/review/publish/approve/acknowledge/repair/QC, parts receiving, an invoice/payment/refund, an appointment conflict, customer collection, and branch switching.

The repository changes and disposable database checks do not apply this migration to a hosted database, send real invitations/messages, or deploy the site.

## Validation

- `npm run test:db`: fresh disposable PostgreSQL bootstrap, all prior regression tests, new persona workflow tests, and two-connection concurrency checks for publication, approval, payments and appointment capacity. `UPDATE_DB_TYPES=1` regenerates the catalog contract and function manifest; the normal command compares them without changing the committed contract.
- `npm run typecheck`, `npm run lint`, `npm run test`, `npm run test:edge`, `npm run build:node`.
- Synthetic browser fixture: `tests/browser/operations.html` with `tests/browser/vite.config.ts`; use dummy Supabase settings and intercept its `/mock-api/` requests. Mobile checks at 390px cover repair/parts/billing layouts and line entry. IndexedDB checks cover persistence, account/shop separation, edit replacement, and discard. The fixtures never use production credentials.

# Workshop roles and handoffs

The homepage **Try Demo** button opens a shared visit or a rehearsal for one of six personas. Each rehearsal has a separate practice order. Switching roles inside the shared visit keeps the same vehicle, prices, decisions and history. The demo simulates the steps handled by other people when rehearsing one role. It uses session storage with an in-memory fallback and makes no real payments, bookings or stock changes.

## Workshop access

- **Service advisors** check vehicles in, inspect them, photograph findings, prepare and review estimates, publish service links and acknowledge customer decisions. Work → Inspections & Approvals surfaces the next action. Advisors handle invoices, customer questions, follow-ups, arrivals and key handovers.
- **Technicians** open My Assigned Work to see their vehicles. They can read inspection results, record blockers, perform approved repairs, run their labor clock and complete rework. They cannot create findings, publish inspections or sign off quality checks under the default policy.
- **Quality analysts** use QC Pending and Failed checks. They verify the work, perform operational checks and record an outcome with a note. They can read the inspection and repair history.
- **Parts specialist:** use Work → Parts blockers; request/order/backorder/receive/return parts in the order's Parts tab. Ordering records a PO reference. Received and returned requests with a SKU create stock movements. Work includes supplier creation and stock adjustments for opening balances, issues to repairs and count corrections.
- **Shop owner:** manage staff roles, cancel/resend pending invitations, configure scheduling capacity and collection hours, and view Reports. Each order has itemized invoices, an append-only manual payment/refund ledger and remaining balance.
- **MSO operator:** create a branch in Branches, switch active shop, configure/manage staff in each branch, and compare accessible branches in Reports. Branches share an organization but retain separate customer/order records and currencies. Owners become MSO operators when they create a branch. Explicit branch memberships determine access; a tenant ID supplied by a client grants no access.
- **Customer:** continue using a service link without signing in, ask questions/read shop replies, view itemized invoices and recorded balances, book or change collection for completed vehicles, submit feedback, and request replacement links. `/customer` offers a verified-email account to see visits across vehicles/shops whose customer record uses that email. Customer signup creates no staff profile or shop.

## Enforced handoffs

1. The advisor starts the inspection and records findings and photos.
2. The advisor submits the inspection and checks the estimate.
3. Record advisor review. Editing any finding or photo invalidates submission/review.
4. Publish the immutable estimate and share its link. Publication creates an approval follow-up due in one day.
5. Customer approves/declines recommendations. Only approved recommendations create repair tasks. Decisions close approval follow-ups; declined work creates a 30-day follow-up.
6. Advisor acknowledges the recorded decisions.
7. The assigned technician executes the approved tasks and records labor. Starting labor requires at least one approved recommendation in the latest acknowledged version, independently of the legacy optional DVI setting. Revisions never inherit approval.
8. Finish approved work and stop all labor clocks before passing QC. A failed check blocks completion, including inline sign-off. When approved tasks exist, a technician must reopen and finish an affected task before a quality analyst can record a fresh pass. Reopening a completed order resets QC. Running labor prevents archiving and branch switching.
9. Issue the itemized invoice and record externally collected payments/refunds. Issued invoices cannot have their totals changed through the legacy total editor. Refund all net collections before voiding/replacing an invoice.
10. The customer books collection during local opening hours. Only one live collection can exist per order. The advisor records arrival, verifies the order is ready and confirms key handover. Completion records the staff member and time. The portal then shows collection as complete.

## Offline inspection outbox

Advisors can queue new findings, edits and evidence for an already-open inspection. The first online request and subsequent retries of a new finding share one request ID. The database checks the shop, advisor, request ID and stored values. A repeated request for the same brake finding returns the original item ID. A conflicting request keeps the pending entry for review. Existing findings retain their optimistic edit timestamp. A photo requires a synced finding ID.

IndexedDB stores pending work in this browser, scoped by shop and user. The app requests persistent browser storage when queueing; if the browser declines or does not support it, the UI warns that storage is best effort and should be synced soon. Appointment bookings, reschedules and status changes, vehicle check-ins, and order status transitions can also be queued while offline. They remain provisional until sync; the server rechecks permissions, scheduling, active-vehicle rules, saved order versions and workflow guards. Idempotency receipts make uncertain retries return the same appointment or repair order without applying a transition twice. On reconnection the open app checks the active identity and shop and retries pending jobs without prior errors. **Sync queued work** also retries failed jobs. A late response cannot clear a newer edit. Pending inspection work blocks submission, review and publication on this device. Reconcile pending changes before switching accounts, clearing browser storage or publishing from another device.

Repair-order status changes move forward one configured pipeline stage at a time. Later stages stay unavailable until the preceding stage is complete; staff can still move backward for rework. The database enforces this sequence during online and queued synchronization, alongside the existing DVI, vendor, technician, QC and version checks.

The production manifest supports installation over HTTPS. The service worker precaches a data-free recovery route and its entry assets, plus the manifest and icons; it also caches up to 128 additional visited fingerprinted assets. Opening the installed app offline opens the recovery shell, lists queued work for the local session user, and preserves the requested page for retry after connectivity returns. It does not cache private pages or business records. Opening a new inspection, signing in and sending estimates require connectivity. There is no background upload after all tabs close. Repair task changes, labor clock start/stop, parts-request create/update actions, invoice issuance, payments, refunds, voids and failed-payment records can queue while the app is open and remain provisional until server sync accepts them; the server validates queued parts lifecycle transitions and records receipt IDs transactionally to prevent duplicate inventory movements. Offline billing receipts use atomic database wrappers from migration 0047.

## Operational boundaries

- WhatsApp remains click-to-chat. Staff press Send. Follow-ups never manufacture a send, delivery, or read receipt.
- Payments/refunds are records of transactions already handled outside the app. Failed collection attempts retain an append-only reason, method, amount and optional reference without changing invoice balance. There is no payment gateway or movement of funds.
- Invoices preserve descriptions, quantities, unit prices and an explicit tax amount; jurisdiction-specific tax calculation, accounting exports and fiscal invoicing integrations are not included.
- A PO reference identifies an order request. There is no electronic supplier ordering integration. Stock consumption/count corrections are explicit adjustments.
- Collection slots are 30 minutes, offered daily for the next seven days using shop hours/capacity. The Schedule screen uses the device timezone and labels it; the customer collection screen uses the shop timezone. Holiday and staff-shift calendars are not modeled.
- New-visit appointments can be booked before a customer/vehicle exists. Staff use normal Check in to create the repair order at arrival; collection appointments require an existing order. Check-in is not silently inferred from an arrival status.
- Reports keep currencies separate. Response rate includes both approvals and declines and is labeled accordingly; cycle time uses currently completed orders and their latest completion transition.
- Branch membership is explicit for the operator creating the branches. Cross-organization branch transfers, bulk staff transfers and centrally synchronized configuration templates are not included.
- Customer account access requires a verified email matching the customer record. A service token grants only its service record, never the entire customer's history.

## Deployment

1. Back up the database and reconcile the migration ledger. Sync pending findings and photos from all accounts before the change, including technicians who previously edited inspections. Stop active clocks. Review duplicate pickup appointments and resolve them with staff. The release preserves existing records.
2. Apply the reviewed journal through **0051** to a clean staging database when available. From 0028, commit **0029_quality_analyst_role.sql** before running 0030. PostgreSQL must commit a new enum value before the next transaction can use it. With a batch migrator, first run 0029 separately in autocommit mode, then let the migrator record its idempotent statement and apply 0030–0051. New databases also need this treatment for 0025. Offline receipt migrations 0037–0042, payment migration 0043, and parts migrations 0044–0045 were run manually through Lovable SQL Editor in Shopos Digital Storefront. Migrations 0046–0051 were also applied there; 0049 adds idempotent offline appointment reschedule and status actions, 0050 aligns the receipt RPC lock order with the online action, and 0051 enforces same-shop core references. Migrations 0050 and 0051 and the 0051 ledger hash are verified. Row 6 in the hosted Drizzle ledger remains unidentified, so do not use the automated migrator against the hosted database until history is reconciled. Apply the schema before releasing the new app.
3. Verify global permissions and any shop or individual exceptions in Access. Owners and managers retain oversight. Existing exceptions are retained and can change the defaults. Review assignments for active orders. Add quality analysts where the shop previously depended on a technician or advisor for sign-off. Refresh any permission drafts based on the old role catalog.
4. Deploy the updated `customer-portal` Supabase function, including `_shared/customer-workflows.ts` and the updated staff invitation handler, when using the managed Cloud backend. The Node bridge now forwards `customer_workflow` actions.
5. Deploy the updated Node application with the existing server-only credentials or managed Cloud bridge secret. No new payment-provider credentials are needed.
6. In Supabase Auth, allow `/customer` alongside existing application redirect URLs and keep email confirmation enabled. Add the customer's own email at check-in or in the order's Follow-ups & questions → Customer account email panel for customer account history to match.
7. Review Settings → Shop: appointment capacity and collection opening/closing hours. The default is four concurrent appointments, collection 09:00–18:00 daily. Existing custom settings are retained.
8. Run the read-only deployment audit with `DEPLOY_DATABASE_URL` against the target database. The audit now includes the new privileged customer RPCs, workflow RLS tables, and function hashes.
9. Smoke-test an owner, advisor, technician, quality analyst, parts specialist and customer through the full visit, including a failed check and rework, parts receiving, an invoice/payment/refund, an appointment conflict, customer collection, and branch switching.

The repository changes and disposable database checks do not send real invitations/messages or deploy the site. Migrations 0046–0051 were applied and verified in the hosted ShopOS database; row 6 ledger history, full schema parity and other hosted acceptance checks remain open.

## Validation

- `npm run test:db`: fresh disposable PostgreSQL bootstrap, all prior regression tests, new persona workflow tests, and two-connection concurrency checks for publication, approval, payments and appointment capacity. `UPDATE_DB_TYPES=1` regenerates the catalog contract and function manifest; the normal command compares them without changing the committed contract.
- `npm run typecheck`, `npm run lint`, `npm run test`, `npm run test:edge`, `npm run build:node`.
- Run `npm run test:browser` against the disposable database. Set `CHROME_CHANNEL=chrome` to use installed Chrome. This covers browser interaction, inspection retries, forms and admin controls.
- Verify a production build on a phone and tablet. Open the demo, record an inspection as the advisor, approve one repair and decline another, acknowledge the scope, issue parts and complete labor as the technician. Fail QC, finish rework and pass QC. Check the invoice, pickup, receipt, role history and reset. Reload offline and retry after reconnecting.

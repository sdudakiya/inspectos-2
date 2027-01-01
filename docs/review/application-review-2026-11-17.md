# ClaritAuto application review

Reviewed 17 November 2026 (Asia/Kolkata), against commit `015d1c0` on `main`.

## Assessment against your goal

Your goal is to make servicing easier and more transparent for both car owners and service centers through photos, PDFs, status updates, and a smooth shared experience.

**ClaritAuto currently provides a useful workshop operations foundation and a limited customer inspection-approval flow. It does not yet provide a complete, dependable shared service record.** The highest-value next investment is to connect trustworthy evidence, explicit approvals, progress, and documents in one customer journey.

Production deployment is acknowledged as completed based on your report. This review does not assume deployment is still pending. The public deployment at [inspectos.kalindimarketing.com](https://inspectos.kalindimarketing.com) was subsequently inspected read-only in a browser. The deployed schema/permissions, storage configuration, and authenticated production workflows remain unverified; no production changes or real-customer data requests were made.

## What is already in place

- **Workshop operations:** vehicle/customer check-in, existing customer lookup, repair-order board, configurable statuses, timers, ETA, technician and bay assignment, bay conflict checks, parts vendors, QC, archive action, and order activity history.
- **Inspection capture:** templates, green/yellow/red findings, customer-facing notes, estimated item costs, camera/image uploads, and circle/arrow/freehand annotation. Photo markup is implemented despite the old roadmap's unchecked wording.
- **Customer approval:** an unguessable, expiring inspection link, recommendations with prices, approval/decline buttons, a signature canvas, consent wording, and authorization recording.
- **Manual communication:** WhatsApp click-to-chat for check-in, progress, inspection link, and vehicle-ready messages. Staff press Send; history correctly labels link openings rather than claiming delivery. This is the deliberately chosen product behavior, not a missing API integration.
- **Access control foundation:** shops, roles, database permissions, row-level policies, explicit shop filters in application reads, query-cache clearing on account change, and transaction-based order mutations.
- **Public presentation:** a branded landing page already exists. The older audit's suggestion to create one is stale.

Sources: [routes](../../src/routes/), [inspection](../../src/components/ro/InspectionPanel.tsx), [markup](../../src/components/ro/PhotoMarkupDialog.tsx), [WhatsApp controls](../../src/components/ro/WhatsAppLinkButton.tsx), [permissions](../../src/lib/permissions.ts), [core schema](../../drizzle/migrations/0000_shopos_core_schema.sql), [transition guards](../../drizzle/migrations/0004_transition_guards_tech_bay_dvi.sql).

## Findings that should shape the next work

Priority meanings: **P0** repair before expanding customer approval reliance; **P1** necessary for the core transparency promise; **P2** important for sustained adoption and scale. These are sequencing recommendations, not delivery-date commitments.

### F01 · P0 · Public approval RPC bypasses the stronger approval boundary

The current server calls `portal_authorize_public`, which is executable by `anon` and `authenticated`. It does not apply the exact-coverage, duplicate-ID, and boolean validation added to the older service-only `portal_authorize` function. Direct RPC callers also bypass server PNG/consent checks and application rate limits.

**Reproduced locally using the actual SQL:** a valid token plus empty decisions and a blank signature marked the order approved. Repeating the same $100 finding twice returned an approved total of $200. Sending one decision for two recommended findings also succeeded. This requires possession of a valid inspection token; tokenless access was not demonstrated and invalid-token reads correctly returned nothing.

The newly public `consume_api_rate_limit` also lets the caller choose the window and maximum. A local test exhausted the normal five-attempt limit, changed the window directly, then obtained another allowed attempt under the normal window.

**Action:** enforce approval invariants in the database transaction reached by every entry point. Restrict RPC exposure or enforce fixed limits inside that boundary. Preserve token validity, expiry, and replay protection. Test direct Data API requests, not only the React form.

Evidence: [public RPC](../../drizzle/migrations/0008_portal_public_rpc.sql#L71), [grants](../../drizzle/migrations/0008_portal_public_rpc.sql#L143), [older validation](../../drizzle/migrations/0005_security_limits_and_staff_activation.sql#L70), [server caller](../../src/api/portal.functions.ts#L117), [local results](local-approval-results.txt).

**Current status (1 Jan 2027): resolved in the checked-in migrations and verified in the live Shopos Digital Storefront database.** The effective grants for `portal_authorize_public`, `portal_authorize`, and `consume_api_rate_limit` deny both `anon` and `authenticated` while allowing `service_role`. The hardened service-only authorization path and exact-coverage tests are in migrations 0005/0009 and `tests/database/approval-boundary.test.sql`. The old reproduction describes the 17 Nov 2026 revision and is not a current-state finding.

### F02 · P0 · Approved photo evidence is still deletable below the UI

The inspection screen hides edit/delete controls after authorization, and item-content policies block edits after approval. However, `dvi_media` and storage delete policies only check shop membership and editing permission; they do not require the inspection to be unapproved.

**Reproduced locally:** an authenticated staff user deleted both a photo's metadata and its storage-object row after authorization. This defeats the evidence-preservation expectation even though the UI appears locked.

**Action:** protect approved evidence at both metadata and object-storage boundaries. Use immutable evidence versions or append-only replacements with audit trails. Store originals alongside annotations rather than retaining only the flattened annotated JPEG. Verify that cleanup jobs cannot delete evidence under an active approval.

Evidence: [media policies](../../drizzle/migrations/0000_shopos_core_schema.sql#L355), [storage policies](../../drizzle/migrations/0001_shopos_business_functions.sql#L353), [UI lock](../../src/components/ro/InspectionPanel.tsx#L442), [annotation export](../../src/components/ro/PhotoMarkupDialog.tsx#L122), [local results](local-approval-results.txt).

**Current status (1 Jan 2027): resolved in the checked-in migrations and verified in the live Shopos Digital Storefront database.** Live catalog queries found `protect_finding` and `protect_media` on `dvi_items` and `dvi_media`, plus `protect_inspection_object` on `storage.objects`; each trigger calls a guard function whose source contains the published-evidence rejection. The disposable PostgreSQL regression in `tests/database/approval-boundary.test.sql` rejects deletion of published photo metadata and both annotated and original storage objects, including cleanup under `service_role`. The old reproduction describes the 17 Nov 2026 revision and is not a current-state finding.

### F03 · P0 · Repository migration/release evidence has drifted

There are nine SQL migrations, but the Drizzle journal contains only seven, ending at `0006`. `0007_dvi_template_selection` and `0008_portal_public_rpc` are absent. The app calls the new functions, while generated database types do not contain the public portal RPCs. A release using the journal cannot be assumed to install every checked-in SQL file.

The older audit claims blocking GitHub Actions CI. There is no tracked `.github` workflow in the current checkout. Current TypeScript checking fails with 34 diagnostics, including missing portal RPC types and the resulting portal payload errors. These are pre-existing at the reviewed revision, not failures introduced by this report.

**Action:** compare the actual production schema and migration ledger read-only; reconcile history using verified hashes rather than blindly rerunning migrations. Regenerate database types and restore a required CI gate for locked installation, type-checking, tests, migration completeness, and build. Add a journal-to-SQL completeness check. The SQL itself successfully bootstrapped in the disposable database when all nine files were explicitly applied.

Evidence: [journal](../../drizzle/migrations/meta/_journal.json), [migrations](../../drizzle/migrations/), [portal callers](../../src/api/portal.functions.ts#L44), [generated types](../../src/integrations/supabase/types.ts), [validation](validation.txt). Live production drift remains unverified.

### F04 · P1 · Uploaded inspection photos never reach the current portal payload

`portal_get` returns `media: []` for every finding. The customer UI has an image renderer, but it receives no images. The staff screen separately generates signed image URLs for staff only.

**Reproduced locally:** with a stored photo linked to a finding, the public portal returned zero photos. The marketing promise of customer-reviewable photos therefore exceeds this checked-in customer path. The green/healthy-findings section also renders only titles, so healthy evidence would need UI work even after the payload is fixed.

**Action:** resolve only the media attached to the token-authorized inspection, produce short-lived signed URLs, and add mobile zoom/fullscreen viewing and useful error states. Keep the bucket private. Cover originals and annotated views without exposing staff-only records.

Evidence: [empty media payload](../../drizzle/migrations/0008_portal_public_rpc.sql#L51), [customer photo rendering](../../src/routes/portal.$token.tsx#L233), [healthy findings](../../src/routes/portal.$token.tsx#L285), [staff signed URLs](../../src/components/ro/InspectionPanel.tsx#L295).

### F05 · P1 · Estimates and additional work need explicit versions

Before approval, staff can change an inspection's notes, conditions, and prices after its customer link has been shared. The same link reads the live rows; there is no published estimate snapshot or version for the customer to approve.

**Reproduced locally:** a sent $100 finding was changed to $999, and the existing customer link immediately returned 99,900 cents. This can make the customer's viewed evidence and final recorded authorization differ under concurrent edits.

After approval, the UI locks the inspection and `dvi_start` returns the existing inspection. There is no supported supplemental-estimate/reapproval workflow, despite consent wording saying additional work requires further approval.

**Action:** publish a versioned estimate; bind approval to its item, price, media, and total snapshot. Changes create a new version with a visible difference summary and renewed consent. Separate proposed, approved, declined, performed, and invoiced amounts. Add parts/labor/tax/discount breakdowns when required by the target shops.

Evidence: [live portal query](../../drizzle/migrations/0008_portal_public_rpc.sql#L41), [item writes](../../drizzle/migrations/0000_shopos_core_schema.sql#L350), [existing inspection reuse](../../drizzle/migrations/0007_dvi_template_selection.sql#L15), [consent wording](../../src/routes/portal.$token.tsx#L46), [local results](local-approval-results.txt).

### F06 · P1 · Customers cannot track the service journey

The customer response includes shop, customer name, vehicle, RO number, findings, and authorization time. It does not include the current repair status, ETA, status timeline, advisor/contact owner, delay reasons, completed work, or handover status. Customer data loads once; there is no customer-facing progress refresh/poll/subscription.

**Action:** create one service page that answers: Where is my car? What was found? What did I approve? What changed? When can I collect it? Show customer-friendly milestones and a last-updated time. Share that stable page via the chosen WhatsApp links instead of making staff repeatedly type progress narratives.

Evidence: [portal response](../../drizzle/migrations/0008_portal_public_rpc.sql#L61), [customer route](../../src/routes/portal.$token.tsx), [staff status/ETA](../../src/routes/_authenticated/ro.$orderId.tsx#L162).

### F07 · P1 · PDF and general document sharing are absent

No PDF upload, document attachment model, document-management route, generated inspection report, estimate PDF, or completion PDF exists in the current application path. The media schema permits image/video categories, but the actual upload UI accepts images and compresses to JPEG; video is not an implemented workflow.

**Action:** add shop-scoped document records, validated PDF/image upload, attachment purpose/category, version, author, timestamp, and permissions. Generate downloadable inspection, estimate/approval, and completed-work reports. Share secure links through WhatsApp; `wa.me` text links do not automatically attach binary files. Include deletion/revocation and signed-link expiry behavior.

Evidence: [upload UI](../../src/components/ro/InspectionPanel.tsx#L415), [media schema](../../drizzle/migrations/0000_shopos_core_schema.sql#L184), [route tree](../../src/routeTree.gen.ts), [WhatsApp URL builder](../../src/lib/whatsapp-links.ts).

### F08 · P1 · Link creation is mistaken for customer communication in workflow guards

Creating an inspection approval link calls `dvi_send`, updates `sent_at`, sets `dvi_status = sent`, and writes a `DVI_SENT` event before anyone shares the link. The transition guard then accepts that state as an inspection sent to the customer. A tab unmount/refresh also loses the client-held raw link; generating another replaces the previous token.

**Action:** distinguish link prepared, share action opened, customer viewed, and customer authorized. Keep WhatsApp delivery explicitly unknown. Use a stable service link with controlled access and versioned approval requests, or provide a deliberate secure recovery/reissue flow. Avoid treating link creation alone as proof of communication.

Evidence: [link generation](../../src/api/shop.functions.ts#L179), [database send](../../drizzle/migrations/0001_shopos_business_functions.sql#L297), [transition guard](../../drizzle/migrations/0004_transition_guards_tech_bay_dvi.sql#L39), [client state](../../src/components/ro/InspectionPanel.tsx#L59), [manual link semantics](../../src/components/ro/WhatsAppLinkButton.tsx).

### F09 · P1 · Customer approvals need clearer choice and confirmation

Red findings start selected for approval, while yellow findings default to declined. An urgent condition is a technician recommendation, not an explicit customer decision. The signature is pointer-only. Confirmation after reload does not reconstruct a durable approval receipt or clearly show the selected decisions; the action buttons disappear without persistent per-item approval/decline badges.

The customer page says the shop has been notified, but the implementation updates database state and invalidates staff queries; it does not provide a dedicated acknowledgement/alert workflow. Whether a staff member has seen the approval is unknown.

**Action:** start paid work undecided, require an explicit choice, present a final review summary, provide an accessible signature alternative, and show a durable receipt with approved/declined items, totals, version, and timestamp. Add an advisor alert plus acknowledgement or a pending-action inbox.

Evidence: [default decisions](../../src/routes/portal.$token.tsx#L60), [signature canvas](../../src/routes/portal.$token.tsx#L69), [confirmation](../../src/routes/portal.$token.tsx#L188), [Realtime invalidation](../../src/lib/shop-data.ts#L303).

### F10 · P2 · Search and historical records need to cover the whole shop

The board initially loads 100 active orders and searches only loaded pages. An order outside those pages can appear absent. Archived orders disappear from the board; no archive browser, customer vehicle-history page, or owner service-history route is defined. Bay occupancy uses the unpaged active-order query, which also needs explicit scale limits.

**Action:** server-side search and filters, indexed paging, archive/history retrieval, and a vehicle-centric service record. Preserve the current tenant boundaries. Display accurate totals rather than presenting loaded rows as the full shop.

Evidence: [paging](../../src/lib/shop-data.ts#L168), [loaded-page filtering](../../src/routes/_authenticated/board.tsx#L66), [active-only queries](../../src/lib/shop-data.ts#L163), [routes](../../src/routeTree.gen.ts).

### F11 · P2 · Shop-floor reliability is incomplete

Notes/prices save on blur with no visible saving/saved state or conflict handling. Photo uploads are single-image, with no retry queue or progress indicator; a successful object upload followed by failed metadata insertion can leave an orphan. Photo deletion ignores errors. Signed staff photo URLs expire after one hour without a timed renewal. Realtime watches orders, messages, and inspections, but not item/media edits, so multiple technicians may not see each other's changes until another refresh occurs.

**Action:** explicit save state, dirty-change protection, version checks, upload progress/retry/cleanup, and refresh on item/media mutations. Add an offline queue only if pilot connectivity requires it; first make online failure recovery dependable. Photo originals and annotation history should survive retries and replacements.

Evidence: [save/upload/delete](../../src/components/ro/InspectionPanel.tsx#L314), [signed URLs](../../src/components/ro/InspectionPanel.tsx#L298), [subscriptions](../../src/lib/shop-data.ts#L276).

### F12 · P2 · Locale, onboarding and mobile entry need refinement

Prices display `$` directly, phone validation defaults to the US, and the default shop timezone is US-based. There is no shop currency/country setting. If India is a target market, local mobile-number entry and rupee prices need deliberate support; do not infer the target market solely from the developer's timezone. First-time Google signup bypasses the required shop-name form and can fall back to “My Repair Shop.” The live mobile landing page hides the header Sign in button; returning users must find the footer Sign in link.

**Action:** choose supported markets; add country-aware phone input, stored E.164 values, shop currency, locale-aware amounts, distance units, a visible Sign in entry on mobile, and a guided first-run checklist for shop name/contact, inspection template, staff, and WhatsApp workflow.

Evidence: [phone parsing](../../src/lib/phone.ts#L4), [currency display](../../src/routes/portal.$token.tsx#L228), [shop defaults](../../drizzle/migrations/0000_shopos_core_schema.sql#L12), [Google sign-in](../../src/routes/index.tsx#L114), [signup trigger](../../drizzle/migrations/0006_signup_without_sample_orders.sql).

## Operational items requiring external evidence

These are unverified rather than assumed absent: production backup coverage and restore drills, media backup, monitoring/error alerts, proxy/header trust, deployed RPC grants and RLS, bucket creation/privacy/limits, secret bindings, domain/auth redirects, and environment separation. Local `.env` is ignored and is not tracked; only `.env.example` is tracked.

No privacy/terms route, customer export/deletion UI, or retention workflow is present in the application route/schema inventory. Define the actual data-handling policy before implementing these workflows. Token links contain access credentials, so confirm no public caching, referrer leakage, or sensitive token capture in production analytics/logs. Customer portal `noindex` is already present.

## Recommended sequence

### First: restore a trustworthy approval and evidence boundary

Repair F01–F03, verify deployed grants/functions read-only, preserve approved evidence, fix generated types, and reinstate required checks. Acceptance: empty/partial/duplicate/invalid decisions fail through both app and direct RPC; invalid or expired tokens fail; valid decisions succeed once with an exact total; approved media cannot be changed or removed; two shops remain isolated; all migrations are reproducible and type-check passes.

### Next: deliver one complete customer service page

Resolve F04–F09 together: real photos, clear findings, versioned estimates, explicit decisions, status/ETA timeline, secure document links, and a downloadable receipt/report. Keep manual WhatsApp sharing. Acceptance: a customer can understand and complete the full flow on a phone without calling the shop for missing evidence, approval details, or progress.

### Then: make daily use durable

Resolve F10–F12: complete search/history, save/upload reliability, locale/onboarding, advisor inbox, and operational policies. Add before/after completion evidence and customer-accessible service records. Pilot offline support if actual connectivity data warrants it.

### Later: extend based on observed demand

Booking/calendar, maintenance reminders, warranty follow-up, feedback, parts inventory, invoicing/payments, accounting integration, cross-shop management, and analytics are possible extensions. Prioritize them after the shared service record works. Do not require car owners to install a separate app for the initial portal experience.

## End-to-end acceptance scenario for your vision

1. Advisor checks in a vehicle, confirms contact/consent, records concern and existing damage.
2. Technician captures original and annotated photos, findings, and a clear estimate.
3. Advisor publishes estimate version 1 and opens a WhatsApp message linking to the service page.
4. Owner opens it on a phone and sees the vehicle, current status, ETA, findings, photos, and costs.
5. Owner explicitly approves or declines each paid recommendation and receives a durable receipt.
6. Advisor sees the decision and starts only approved work; status and delays stay visible to the owner.
7. Additional work produces a clear version 2 difference and a new authorization, preserving version 1.
8. Completion includes before/after evidence, QC, final documents/PDF, and pickup information.
9. Owner can retrieve the service record later; the shop can find the same record after archival.
10. Repeat with two shops, two staff sessions, slow connectivity, failed upload/save, expired links, and concurrent estimate edits.

## Validation and limits

- `npm test`: **41 tests passed, 7 files**. These predominantly cover helpers, route matching, and mocked WhatsApp behavior; they do not prove real storage, SQL approvals, production RLS, or complete browser workflows.
- `npm run lint`: **passed**.
- `npm run build:node`: **passed**.
- `tsc --noEmit`: **failed, 34 diagnostics**, largely portal RPC/payload types, plus two possibly-undefined template selections. Build success does not replace type-checking.
- All nine SQL files explicitly applied to a fresh **PostgreSQL 18.7 disposable instance** using synthetic Supabase auth/storage schemas. This proves local SQL bootstrap under those stubs, not a real hosted Supabase deployment.
- [Local database harness](local-approval-evidence.sql) verified the findings and positive controls; [sanitized results](local-approval-results.txt) contain no customer data or production tokens. All fixture transactions rolled back.
- The production URL was supplied after the initial report. Public pages were inspected in a browser; no test accounts were supplied. No authenticated browser journey, real upload/download, valid customer inspection session, backup restore, or deployed permission inspection was performed. Public site availability is now directly observed; deployment of a particular commit and its database migrations remains unverified.
- Product source was not changed in this review. The report and evidence are uncommitted review artifacts. Older `docs/audit` remains historical and should not be treated as the current readiness verdict.

## Production public-page follow-up

After the production URL was supplied, the following read-only checks were performed on 17 November 2026:

- **Availability:** [the live homepage](https://inspectos.kalindimarketing.com) loads and displays the ClaritAuto branding and expected landing-page title. The main workshop image loads.
- **Responsive layout:** the homepage fits both 1280px desktop and 390px mobile widths; signup fits 390px. No horizontal document overflow was measured in these views. This does not establish responsive quality inside the authenticated app.
- **Signup presentation:** Start your shop opens the signup form with required first name, last name, shop name, email, and password fields. No account was created and Google OAuth was not invoked.
- **Anonymous route guard:** navigating to `/board` while signed out redirects to `/`; the board is not shown. This is a route-guard check, not proof of deployed database RLS.
- **Malformed inspection link:** `/portal/invalid` displays “Link unavailable” with “This link is not valid or has expired.” This exercises the malformed-token path, not a real inspection or the public approval RPC.
- **Mobile returning-user friction:** the header Sign in button has no visible layout box at 390px; a footer Sign in control remains visible. Recommend keeping sign-in accessible in the mobile header.
- **Console:** no browser console errors were observed during these public-page checks. Warnings on the homepage/signup were not treated as proof of a user-visible failure.

These observations confirm that the public app is reachable and the initial screens work. They do **not** prove the severe database findings are deployed or resolved. The photo/approval findings remain reproduced against checked-in SQL until a controlled staging session or deployed-function inspection establishes the live behavior. See [production-public-checks.json](production-public-checks.json).

## Reproducing the local database evidence

Use a fresh, disposable PostgreSQL database, never the application database. First apply [local-supabase-stubs.sql](local-supabase-stubs.sql); explicitly apply migrations `0000` through `0008` in order; run [local-approval-evidence.sql](local-approval-evidence.sql) with `psql -X -v ON_ERROR_STOP=1`. The stubs provide only the auth/storage surfaces referenced by the SQL and do not emulate PostgREST, Storage API behavior, email, or Realtime delivery. The publication warning with local `wal_level` is expected because no logical replication was tested. Repeat hosted acceptance checks separately against a staging environment with synthetic data.

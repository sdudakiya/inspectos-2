# Clarit Auto — current engineering audit

## Verdict

**Not yet production-verified.** The repository contains interconnected workshop workflows for check-in, repair orders, inspections, estimates and customer approvals, parts, repair labor, QC, itemized invoices and manual payment records, collection, customer service links, branches, and operational reports. Core enforcement is implemented in PostgreSQL functions and RLS. Local source checks are green; hosted tenant isolation, migration state, backups, monitoring, and recovery are not verified. [Workflow guide](../implementation/persona-workflows.md) · [latest validation](08-validation-report.md)

## Work completed in the current goal cycle

- IndexedDB outbox read failures now appear in the inspection queue UI instead of being swallowed. [Outbox UI](../../src/components/operations/OfflineInspectionQueue.tsx) · [offline library](../../src/lib/offline-inspections.ts)
- DVI outbox creation now requests persistent browser storage and warns when the browser only offers best-effort storage, reducing the risk that queued edits or photos are evicted before sync.
- PWA metadata includes 180, 192, and 512 pixel brand icons. The service worker caches public icons and up to 128 previously visited fingerprinted app assets for in-session offline navigation; it never caches rendered private pages or API responses. Focused tests cover offline chunk reads, cache eviction, and private-data exclusions. [Manifest](../../public/manifest.webmanifest) · [service worker](../../public/sw.js) · [tests](../../src/test/service-worker.test.ts)
- Removed the unused Meta Cloud API sender and public inbound WhatsApp webhook. Staff communication now uses WhatsApp Web links, with a history record for link openings and no claim of delivery. Historical schema fields were retained. [WhatsApp Web action](../../src/components/ro/WhatsAppLinkButton.tsx) · [opening record](../../src/api/shop.functions.ts)
- Removed the route from the generated route tree and added a routing regression test that ensures no inbound WhatsApp webhook is exposed. [Route tree](../../src/routeTree.gen.ts) · [test](../../src/test/app-routing.test.tsx)
- Formatted the four release-gallery capture scripts so the repository-wide blocking lint command passes.
- Added direct `dev` pushes to the GitHub verification workflow. CI passed on `e5648e9` with PostgreSQL security checks and the Node production build, on `25715ab` with the offline asset-cache tests, and on `e76ac24` with browser-storage durability changes.
- The CI gate now installs Chromium and executes the existing real-browser workshop flows plus SQL and concurrency tests against one disposable database. This full gate passed on `9861663`.
- Offline appointments, vehicle check-ins, order status changes, and stock adjustments now use durable shop/user-scoped queue entries with server validation and idempotency receipts. Local typecheck and all 175 unit/component tests pass. The full CI gate on `d2de39b` verified the cold-offline recovery shell in production Chromium and cross-shop transition denial. The stock SQL test passes; I corrected the new RPC type’s ordering to match the generated catalog and am rerunning the contract check. Hosted state remains unverified. See [validation](08-validation-report.md).
- Stock adjustments now use a durable outbox entry and a shop/user/request-scoped SQL receipt. Same-request retries return the original result, changed payloads are rejected, and a shared request ID cannot cross shop boundaries. Targeted outbox tests pass; the new migration's disposable PostgreSQL test is awaiting CI because this workspace does not have PostgreSQL binaries.

## Remaining release blockers and limits

- The `dev` branch is on `origin/dev`, but hosted Supabase migration state and direct RLS denial checks have not been verified. The configured migration URL cannot be used with Drizzle until it is a PostgreSQL URI; follow the [production readiness runbook](../operations/production-readiness.md).
- Offline capability covers advisor edits and photos for an already-open DVI, appointment bookings, vehicle check-ins, order status changes, stock adjustments, repair task updates, labor clock start/stop, and queued parts-request creation and updates. A cold offline launch opens the cached recovery shell and lists that account’s queued work. Starting new authenticated workshop work after a cold launch, invoicing, and payments remain unsupported offline. Parts changes are provisional until the server validates them; hosted receipt migration 0044 and service-role revoke migration 0045 were applied and their catalog ACL/source checks passed.
- The source stack is React/TanStack Start/Supabase, while the master objective names Vue/TypeScript/Pinia/NestJS. No migration has been made; the existing stack and database guards should be documented and evaluated before a costly rewrite.
- Actual staging and production configuration, cross-tenant API/RLS behavior, hosted storage, backup restoration, monitoring, and deployment procedures remain unverified.
- The current user-facing billing workflow records itemized invoices and externally collected payments/refunds; it does not move funds through a payment processor or export to accounting systems.
- Privacy and terms files exist at repository root, but the app has no published customer-facing legal routes or implemented retention/export/deletion workflow. Legal scope and policy details require business decisions.

See [gaps and roadmap](07-gaps-and-roadmap.md) and [validation](08-validation-report.md) for evidence and remaining work. This report records progress; it does not claim the full master objective is complete.

# ClaritAuto release deployment

This is a source release for the owner to deploy. Offline receipt migrations 0037, 0038, 0040, 0041 and 0042, failed payment attempt migration 0043, parts receipt migration 0044, and service-role revoke migration 0045 were run in the Lovable SQL editor for Shopos Digital Storefront. The 0042 and 0043 RPC source hashes and grants plus the 0044 source hash and final grants were confirmed in the live catalog. Migration 0043 has RLS enabled; `anon` and `service_role` cannot read its table, authenticated staff read through the billing permission policy, and only authenticated can execute its RPC. Migration 0044 has the same execute policy after 0045 removed the inherited service role grant. This does not establish that the rest of the source journal is applied or reconcile the existing hosted Drizzle ledger. The CI database suite uses a disposable PostgreSQL cluster; the current local environment lacks `pg_config`, so that suite cannot run here. Hosted Storage, PostgREST, Realtime and authentication still require the acceptance checks below.

Follow the [workshop release checklist](persona-workflows.md#deployment) for the current role, offline and handover changes. The [0016 checklist](SUPABASE-MANUAL-0016.md) covers the earlier customer workflow bridge.

## Before deployment

Use Node 22 and Bun 1.3.11. Back up the database and storage objects separately and confirm your restore procedure. Keep the previous application build available. Arrange a maintenance window: the new database boundary intentionally removes public access to legacy approval RPCs, so the old portal cannot remain in service during the database/application switch.

Set real public Supabase values from `.env.example` before building. `VITE_` values are embedded in browser files; never put a service or secret key there. For Hostinger + Lovable Cloud, follow the managed backend instructions below. The direct admin-key and database-connection instructions in this runbook apply only to an independently managed Supabase project; Lovable Cloud does not export those credentials.

## Hostinger + Lovable Cloud

If Lovable implements the bridge as a hosted API route instead of an Edge Function, publish that Lovable app to activate the route. Set Hostinger's server-only `HOSTINGER_BACKEND_URL` to its full endpoint, for example `https://shopos-digital-storefront.lovable.app/api/public/customer-portal`. Keep `SUPABASE_URL` pointing to the database project; do not replace it with the Lovable app URL. The route must accept the same POST `{ action, data }` contract, `x-backend-secret`, and staff Authorization header. Without `HOSTINGER_BACKEND_URL`, the application uses the Edge Function URL below. A preview-only route is not sufficient for production. Hostinger remains the customer-facing site.

Hostinger serves the Node application. The `customer-portal` Edge Function runs privileged portal reads, approval, document uploads, staff invitations, and WhatsApp link-opening records inside Lovable Cloud. Hostinger does not need the managed database's admin key. Customer tokens are still checked by the database, and staff actions verify the user's JWT and shop permissions inside Cloud.

1. Generate a random shared secret locally, for example with `openssl rand -hex 32`. Keep the value private and do not commit it.
2. In Lovable, add a custom secret named `HOSTINGER_BACKEND_SECRET` with that value. Add `APP_ORIGIN=https://inspectos.kalindimarketing.com` for staff invite redirects. Leave Lovable's built-in `SUPABASE_*` credentials managed by Lovable.
3. Sync the repository changes to the Lovable-connected branch without rewriting its history. Ask Lovable: "Deploy the existing supabase/functions/customer-portal Edge Function, including its _shared dependencies. Keep verify_jwt=false as configured; the handler must verify x-backend-secret before doing any work and validate staff JWTs for staff actions. Use the managed credentials only inside Cloud. Do not make portal RPCs executable by anon or authenticated."
4. Confirm the Cloud database has the schema/functions through the latest migration in `drizzle/migrations/meta/_journal.json` (currently 0045). The selected Lovable project's catalog confirmed offline receipt RPCs from 0037, 0038, 0040, 0041 and 0042, task/labor/stock tables, the shop role-permission policy, and failed payment attempt storage/function from 0043. Migrations 0044 and 0045 were applied and verified in Lovable SQL Editor; 0044's function source hash matches the manifest, with execute limited to authenticated. The live Drizzle ledger has six rows: five match 0000–0004 and one current-unmatched hash. Full journal parity and ledger history remain unresolved. Do not run automated migrations until the unmatched hash is identified and manual applications are reconciled. Apply enum migration 0029 in its own committed transaction before 0030. Use Lovable's managed SQL editor for hosted SQL; do not run direct database migration commands against Lovable Cloud.
5. Set Hostinger runtime variables `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `HOSTINGER_BACKEND_SECRET`. Use the same project URL as the frontend and the exact same shared secret as Cloud. Keep the existing public `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for builds. Do not add any `VITE_` version of the shared secret.
6. Rebuild and restart Hostinger with the updated source. Use `npm run start:node` so the runtime configuration check runs. Setting the secret on an older build does not enable the bridge.
7. Reopen an existing customer link and verify it renders. Confirm an unknown token is rejected, an incorrect bridge secret returns HTTP 401, and staff actions without a valid user JWT are denied. Check Cloud logs if the bridge returns 401 (mismatched secret), 404 (function not deployed), or 503 (missing/short Cloud secret). Test approvals only with a synthetic inspection.

The `verify_jwt=false` setting allows customers without staff accounts to reach the handler; the shared-secret check remains mandatory. This is a server-to-server endpoint, and the browser must never receive the shared secret. Database portal and rate-limit RPCs remain service-only.

Customer communication uses WhatsApp Web links. Staff reviews and sends each prepared message in WhatsApp Web; the app records that the link was opened and makes no delivery claim. The unused Meta sender and inbound webhook were removed to match the product communication requirement. Historical database provider columns/tables remain for compatibility and are not used by the application.

Reference: [Lovable Edge Functions](https://docs.lovable.dev/features/edge-functions) and [Lovable secrets](https://docs.lovable.dev/features/secrets). The deployment and live acceptance checks must be completed in the connected accounts; local tests do not deploy the function or set hosting secrets.

Run `npm test -- src/test/portal-server.test.ts src/test/cloud-backend.test.ts` and `npm run test:edge` to check the Hostinger bridge and Cloud handler locally. The handler tests use mocked database calls; live database grants, migrations, and storage still need the hosted checks above.

The local verification build uses public placeholders. Rebuild the source with your actual public project settings; do not deploy the workspace `.output` directory.

## Database reconciliation

Run `DEPLOY_DATABASE_URL=... npm run audit:deployment` with a read-only-capable database connection. The report contains migration hashes, grants, RLS, private buckets and function hashes without printing credentials. Exit 2 indicates missing migrations or drift; exit 1 means the audit could not finish. Before upgrade, missing new migrations are expected.

The current journal contains 45 migrations, 0000 through 0045. Entries 0007 and 0008 were absent from an earlier journal revision. Offline receipt migrations 0037, 0038, 0040, 0041 and 0042, failed payment attempt migration 0043, and parts receipt / execute-grant migrations 0044 and 0045 were manually applied with Lovable SQL Editor and are not confirmed in its existing migration ledger. Compare the live ledger and actual schema before applying or reconciling any migration. Do not blindly bootstrap existing tables, insert guessed ledger entries, or ignore unknown hashes. Resolve differences against a database copy first.

After reconciliation, commit the enum additions in 0025 and 0029 individually if still pending. Both statements are idempotent. Then run `npm run db:migrate` using the direct migration connection. Then run the read-only audit again; require exit 0. It verifies exact recorded hashes and timestamps, restricted portal/rate-limit functions, RLS, private bucket presence and critical function bodies. It complements the hosted workflow checks; it is not a complete hosted security scan.

## Build and launch

1. Run `bun install --frozen-lockfile --ignore-scripts`.
2. Run `npm run check:migrations`, `npm run typecheck`, `npm run lint -- --max-warnings 0`, and `npm test`.
3. With local PostgreSQL tools installed, run `npm run test:db` against its disposable database (never production).
4. With real public project values set, run `npm run build:node`.
5. Launch with `npm run start:node` and the server-only environment settings. Configure HTTPS and authentication redirect URLs for `https://inspectos.kalindimarketing.com`.

The reverse proxy must overwrite forwarded client-IP headers and prevent direct access to the application port. The current rate limiter reads Cloudflare, real-IP, then forwarded-for headers; configure the proxy to remove untrusted incoming alternatives and supply the correct client address. Token limits also apply independently.

The verification workflow is included in `.github/workflows/verify.yml`. Configure the repository to require its verification job before merging; branch protection has not been configured remotely.

## Hosted acceptance checklist

Use synthetic customers and two separate shops:

- Complete shop setup with explicitly chosen country, currency, locale, timezone and distance unit; new shops have no preset market. Existing shop settings remain compatible.
- Check in a vehicle, save findings, upload and annotate a photo, reopen the order, publish an estimate and copy/share its link. Verify original and marked photos on mobile.
- Open the customer link, make every decision explicitly, enter a name and consent, submit, reload and verify the durable receipt. Try a duplicate submission and simultaneous submissions; only one receipt should exist.
- Verify staff acknowledgment and the pending inbox. Create a supplement, confirm old decisions remain readable, and approve the new version separately.
- Post customer progress and delay updates. Verify the customer sees only the intended timeline and latest status.
- Upload a private PDF/image document, download through the customer page, revoke it and verify new access is denied. Export Print / Save PDF and inspect the output.
- Record completed-work and invoice totals; verify they remain separate from approved estimates.
- Search beyond the first page, inspect archived and vehicle history, and confirm another shop cannot access these records or objects.
- Verify stable links survive a second share; revoke links and check fresh requests fail. Test signed-out, expired-link and interrupted-upload behavior.
- Verify actual Realtime refresh, proxy rate limits, server logs and health monitoring. Confirm database and storage restoration using your hosting procedures.

## Release behavior and recovery

Service links last 90 days; issuing another link preserves earlier links until revoked or expired. Signed media/document URLs last 15 minutes, so already issued URLs can remain usable until their expiry after revocation. Published evidence and registered documents are retained, including revoked documents. Define business retention and deletion procedures before operating them; this release does not automatically erase audit evidence.

PDF export uses the browser's Print / Save PDF dialog. Itemized invoices and manual payment/refund records are supported; this application does not process payments. WhatsApp click-to-chat opens a prefilled message and requires the staff member to send it; a share action is not proof of delivery.

If deployment fails, stop traffic and repair forward or restore a known compatible database/application pair using your verified backups. Do not restore permissive legacy grants as a workaround or delete protected evidence to make an older app work. Preserve Lovable history: do not force-push or rewrite published commits.

## Dev rollout through migration 0020

On staging, apply only migrations missing from the target, in order through
`0020_safe_checkin.sql`. Run `verify-safe-checkin.sql` after 0020. The earlier
0016 verifier is specific to that release and expects the older
`operations_action` body. Deploy the matching frontend with 0020.

Before production, use a synthetic customer with two vehicles. Book a service
appointment with a pickup promise at least a day later, mark it Arrived, then
check it in from the board against the older vehicle. Verify that the other
vehicle's odometer is unchanged, the pickup promise is on the repair order,
and intermediate appointment slots remain available. Try checking in the same
appointment from two sessions and confirm one linked order. Walk that order
through inspection review, an explicit approval and decline, typed signature
and consent, advisor acknowledgment, repair, QC, and collection. Verify an
owner can correct a separate untouched order and that a shared order cannot
be reassigned.

0020 converts legacy service bookings longer than 12 hours to a 30-minute
arrival slot and preserves their previous end as the pickup promise. Review
existing shorter bookings in Schedule if their end represented a pickup
promise. Older data used the same field for both meanings.

## UX testing branch through migration 0021

Apply pending migrations through `0021_ux_workflow_guards.sql` on the test database, then run
`verify-ux-workflow-guards.sql` and deploy the matching application. Set the application's
`APP_ORIGIN` to that environment's public HTTPS origin. For Google sign-in, allow the app root as
well as `/board` in the Auth redirect configuration so signed-out staff links can restore their
destination.

Verify that moving an order with the pickup field blank preserves the existing timestamp. Start
a service appointment from Schedule, check it in, and confirm it links exactly one order. For a
separate arrived visit, close without service and verify the reason on the appointment.
Check that identity correction and normal check-in both block a vehicle with another open order.
Existing duplicate orders and historically closed appointments are preserved for manual review.
If a shop had multiple default inspection templates, 0021 keeps the standard template when present
and retains the others as selectable templates. Use a test database snapshot if exact pre-upgrade
flags and status labels need to be restored.

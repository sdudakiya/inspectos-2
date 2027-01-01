# ShopOS production-readiness runbook

This runbook separates repository work from Supabase/Cloudflare/GitHub account work. Never paste database passwords, service-role keys, or customer data into chat or commit them.

## Current repository status (1 Jan 2027)

- Local development now launches Node with `--use-system-ca` through the `dev` script. This fixes the local certificate-chain issue without disabling TLS verification.
- The full GitHub CI gate, including Chromium browser workflows, SQL and concurrency checks against a disposable PostgreSQL cluster, passed for migration 0051 and the shop-scoped foreign-key regression on `a406e90` (run [53067431744](https://github.com/sdudakiya/inspectos-2/actions/runs/53067431744)). The local environment lacks `pg_config`, so the disposable PostgreSQL suite cannot be rerun here.
- The server exposes `GET /api/health` as a database readiness probe. It performs a bounded `shops` read, returns only `{"status":"ok"}` or `{"status":"unavailable"}`, and disables response caching. Local Node integration checks passed for healthy and unreachable database responses. No external uptime monitor or alert route is configured; the endpoint does not check Auth, Storage, Realtime, or backup recovery.
- GitHub Actions references were updated to `actions/checkout@v7` and `actions/setup-node@v7`. The full gate passed on `f6fc2b6` in [run 98](https://github.com/sdudakiya/inspectos-2/actions/runs/53053755259), with no Node 20 deprecation annotation in the run summary.
- The migration journal contains 52 migrations (0000–0052). In Lovable project **Shopos Digital Storefront**, migrations 0051 and 0052 were applied through Database → SQL editor after CI passed. Migration 0052 adds 27 validated composite foreign keys for same-shop operational relationships and eight supporting unique indexes; a post-apply catalog query returned 27 constraints present, 27 validated, 8 indexes present, and 0 replaced single-column constraints remaining. Its SHA-256 is `67e19b7a69b7cae61312e4fc2162713f99beccdd32c586b474c6eb2bd5e6af03` and journal timestamp is `1798765359001`. Migration 0051's SHA-256 `9a1f8e0565fa35983583b9db7e712a5c2248625b5f9b2e56c162861edbd560d5` and timestamp `1798765359000` are recorded as row 7. Row 6 remains unmatched: hash `902c339dbeb37620c099d714bdd26b66e0639b31d180764295dc55a63ce2eb40`, which does not match any checked-in migration file, any of the 126 SQL blobs reachable from this repository's Git history, or any of 119 SQL files in local workspaces. The upstream ShopOs repository contains no SQL migration copy matching it. Full Drizzle ledger reconciliation remains open. The current environment lacks `pg_config`, so local execution is unavailable. The local migration URL is still an HTTPS URL rather than a PostgreSQL URI.
- The owner confirms Supabase handles database backups. Supabase documents automatic daily backups for Pro, Team, and Enterprise plans; Free projects need owner-managed exports ([Supabase database backup documentation](https://supabase.com/docs/guides/platform/backups)). The Lovable Backups view for **Shopos Digital Storefront** listed daily database snapshots from 17–31 Dec 2026; the newest shown was 31 Dec at 15:59:53 UTC. The project's plan, actual retention, and PITR setting have not been recorded. Snapshot visibility does not prove a restore succeeds or that private `dvi-media` objects are recoverable. Restore testing and the complete recovery procedure remain open; no restore action was run.
- A fresh read-only SQL Editor review on 31 Dec 2026 returned 35 public base tables with RLS enabled and no `anon` table policies. Inspected policies scope core data and storage paths to `current_shop_id()`; `repair_orders` and `dvi_inspections` expose only SELECT policies. This does not replace hosted two-shop API, Storage, Realtime, or proxy-header denial tests; details are in [hosted catalog review](../audit/09-hosted-catalog-review.md).
- On 1 Jan 2027, a read-only SQL Editor transaction on the Shopos project set `LOCAL ROLE authenticated` and each of two existing users' JWT subject claims. Each user saw an order in their own shop and could not see the other shop's order or customer rows. Both transactions rolled back. This confirms those database-level RLS reads only; no PostgREST/API, Storage, Realtime, workflow mutation, or synthetic staging checks were performed. A refreshed catalog query still found 35 public tables with RLS enabled and both DVI and service-document buckets private.
- The same review found only two public-schema routines with effective `anon` EXECUTE: the static `role_permissions(app_role)` permission-map helper and `touch_updated_at() RETURNS trigger`. No workflow SECURITY DEFINER function was callable by `anon` in the catalog inventory.
- On 1 Jan 2027, live grant checks in **Shopos Digital Storefront** confirmed `portal_authorize_public`, `portal_authorize`, and `consume_api_rate_limit` are not executable by either `anon` or `authenticated`; all three are executable by `service_role`. Live trigger checks also confirmed `protect_finding` and `protect_media` call the published-inspection evidence guard, and `protect_inspection_object` calls the storage-object guard. The disposable PostgreSQL approval-boundary regression rejects deleting published photo metadata and both photo objects, including privileged cleanup. These results supersede the older 17 Nov 2026 findings F01 and F02 in [application review](../review/application-review-2026-11-17.md); they do not establish full hosted API acceptance coverage.
- The GitHub workflow is `.github/workflows/verify.yml`, triggered for pull requests and pushes to `main` and `dev`. Branch protection is unverified.
- The PWA has a manifest, public recovery page, standard icons, and a 128-entry cache for visited fingerprinted app assets. It queues DVI finding/photo edits, appointment bookings, reschedules and status changes, vehicle check-ins, order transitions, repair task changes, labor clock start/stop, parts-request create/update, invoice, payment, refund, invoice void, and failed-payment actions with server validation and idempotent sync. Billing-only staff can sync this outbox, and unchanged action payloads retain their request IDs after uncertain online responses. Migrations 0047–0049 are applied in Lovable. Authenticated app routes and API responses are not cached. A data-free recovery shell and its required public assets are precached at install; a user/shop-scoped IndexedDB snapshot can show up to 100 recent read-only board rows for 24 hours, without phone or VIN. Snapshot envelope and row fields are validated before render; expired or malformed rows are deleted when recovery encounters them. The focused production Chromium offline test verifies snapshot restoration and retry-target preservation. Queued workshop actions require an open app context and server permission verification; cached rows do not establish current server membership or enable offline mutations.
- The checked-in Supabase project reference matches the local project identifiers. The local `LOVABLE_DB_MIGRATION_URL` is still an HTTPS URL, not a PostgreSQL connection URI, so `db:migrate` cannot safely be used until it is replaced locally with the connection string from the Supabase Dashboard.
- The owner previously reported applying migrations 0005 and 0006 in SQL Editor. The current catalog confirms related objects but does not identify those exact migrations in the ledger. Migrations 0037, 0038, 0040, 0041, 0042 and 0043 were run in the selected Lovable SQL Editor; 0044 and 0045 were also applied. The 0043 function source hash and grants were confirmed; its table has RLS, read access only for authenticated users with shop billing permission, and no direct SELECT for anon or service_role. The 0044 work-action receipt function hash matches the repository manifest; `anon` and `service_role` cannot execute it, while authenticated can. Full live-schema parity and ledger reconciliation remain open.
- On 1 Jan 2027, migrations 0046–0052 ran successfully in the Lovable project `Shopos Digital Storefront` SQL Editor. Read-only post-apply queries confirmed migration 0050's function hash and grants, migration 0051's validated foreign keys and supporting indexes, and migration 0052's 27 validated same-shop operational foreign keys, eight supporting indexes, and removal of all 27 replaced single-column constraints. Migration 0052's SHA-256 and journal timestamp were recorded and read back as row 8; row 6 remains unresolved.

## 1. Choose and maintain one migration history

**Recommendation: use Drizzle SQL migrations as the canonical source going forward.** The numbered SQL files are already in `drizzle/migrations`, and `npm run db:migrate` is already configured.

1. In Supabase, verify the project reference in the Dashboard matches `supabase/config.toml` before running any database operation.
2. In the local ignored `.env`, replace `LOVABLE_DB_MIGRATION_URL` with the PostgreSQL URI copied from Supabase **Connect → Direct connection** (or session pooler if the network cannot reach direct IPv6). Require TLS with `sslmode=require`. Do not use the HTTPS Project URL, and do not share the URI.
3. First inspect the Drizzle history table read-only:

   ```sql
   SELECT id, hash, created_at
   FROM drizzle.__drizzle_migrations
   ORDER BY created_at;
   ```

4. Compare each returned hash with the SHA-256 of the matching checked-in SQL file in `drizzle/migrations/`. Row 6 has hash `902c339dbeb37620c099d714bdd26b66e0639b31d180764295dc55a63ce2eb40`; searches of current/local SQL copies, all local Git history, and the upstream ShopOs SQL files found no match. Row 7 is verified as migration 0051: SHA-256 `9a1f8e0565fa35983583b9db7e712a5c2248625b5f9b2e56c162861edbd560d5`, journal timestamp `1798765359000`. Migration 0052's live SQL and catalog changes are verified; its row 8 ledger entry must use SHA-256 `67e19b7a69b7cae61312e4fc2162713f99beccdd32c586b474c6eb2bd5e6af03` and journal timestamp `1798765359001`. Do **not** run `npm run db:migrate` until row 6 and earlier manual applications are identified against an authoritative migration copy or reviewed schema diff. Do not insert guessed rows or rerun non-idempotent migrations.
5. For each future change, add and review a numbered SQL migration, then apply it in Lovable → the intended ShopOS project → Database → Manage → SQL editor. Apply to a staging project first when one is available, verify the result there, then apply the same reviewed SQL to production. Until the remote ledger is reconciled and a PostgreSQL URI is configured, do not use `npm run db:migrate` against the hosted database. Record the project name, SQL Editor result, and a post-apply catalog or hash query for each hosted change.
6. **Completed in CI:** `scripts/test-database.sh` creates an isolated clean PostgreSQL cluster, applies every migration listed in the checked-in journal in order, runs SQL/concurrency regressions, and verifies generated database contracts. Full gate [run 140](https://github.com/sdudakiya/inspectos-2/actions/runs/53080140274) passed on `301a2f5`. This validates a clean bootstrap from the repository's migration sequence; it does not resolve hosted ledger row 6 or establish parity with the Lovable database.

The local migration URL still fails step 2. Hosted SQL-editor inspection, offline receipt migrations 0042 and 0044, failed payment support, parts receipt support, and migrations 0046–0052 are applied in the selected Lovable project. Rows 7 and 8 are recorded and verified; the ledger remains partially unreconciled because row 6 and the reported manual applications for 0005/0006 are unresolved. The read-only deployment audit has not been run against the hosted database after these migrations.

## 2. Separate staging and production

The owner confirms no staging environment exists yet. Staging acceptance tests and restore drills remain unavailable until a separate project and host are created.

1. Create a distinct Supabase project and hosting environment for staging; never point staging at production data.
2. Bind separate environment variables/secrets to each deployment: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Keep the service-role key server-only. Add a separate migration URI only to the protected migration job.
3. Use synthetic customer, vehicle, repair-order, and staff data in staging. Outbound customer communication is staff-reviewed WhatsApp Web; there is no API sender or inbound webhook to configure.
4. Require `.github/workflows/verify.yml` checks before deployment and confirm branch protection. Add protected GitHub Environments (at minimum staging and production), require approval for production, and scope deployment secrets to the matching environment.
5. Confirm the actual hosting account/domain and deployment command before adding an automated deploy job; the build currently emits a Cloudflare-compatible Nitro bundle, but this repository does not prove which account or domain is deployed.

## 3. Backups and restore drills

1. Supabase is the database backup provider per the owner. In the **Shopos Digital Storefront** dashboard, confirm the project's plan, newest snapshot, retention window, and whether point-in-time recovery is enabled. The observed view listed daily snapshots from 17–31 Dec 2026, with the newest at 31 Dec 15:59:53 UTC; confirm current settings against the [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).
2. Record the internal owner and alert path for failed/missed backups. Include private `dvi-media` storage objects in the recovery plan; database-only restore does not restore object files.
3. At a defined interval, restore a backup into an isolated recovery/staging project—not over production—and verify logins, RLS, repair orders, DVI media, and portal behavior.
4. Record restore duration and data-loss window, then update the recovery procedure. Do not claim backups are tested based only on a dashboard “success” status.

## 4. Monitoring and proxy headers

1. Point a GET uptime check at `/api/health`; expect HTTP 200 with `{"status":"ok"}`. An unavailable database returns HTTP 503 with `{"status":"unavailable"}` and `Cache-Control: no-store`; the body contains no diagnostic detail. Configure hosting/Cloudflare and Supabase Auth/Postgres logs, error alerts, an owner/on-call contact, and separate checks for Auth, Storage, Realtime, and backups. Alert on repeated auth failures, server errors, rate-limit RPC failures, and backup failures; avoid logging access tokens or customer payloads.
2. The rate limiter reads `cf-connecting-ip`, then `x-real-ip`/`x-forwarded-for`. If the origin is Cloudflare, restrict direct origin access to Cloudflare and ensure the edge overwrites/strips client-supplied forwarding headers. Otherwise, trust only the hosting provider's documented client-IP header. Never treat arbitrary `X-Forwarded-For` as authoritative.
3. Verify from a staging request that the recorded rate-limit subject uses the real client IP and cannot be changed by adding a forged forwarding header.

## 5. Privacy, terms, retention, and deletion

The owner says legal/privacy, billing, and reporting decisions are not in scope yet. These items remain open; do not publish invented legal promises. Before implementation, decide:

- Applicable countries/states, legal entity, contact address, and who is controller/processor.
- Retention periods and deletion rules for customer/vehicle records, repair orders, photos, signatures, consent records, audit events, IP addresses, and user-agent strings.
- Whether repair/audit records may be anonymized instead of deleted for accounting, safety, or legal-hold reasons.
- Who may request/export/delete data, how identity is verified, response deadlines, and how backups age out.
- WhatsApp opt-in/opt-out language, customer portal consent wording, subprocessors, and breach/contact procedures.

After approval, implement public Privacy and Terms pages plus authenticated, shop-scoped export/deletion workflows and audit logging. Test them with synthetic data before production.

## 6. Hosted acceptance tests

Run against staging only, with two synthetic shops and separate users. Keep production customer records out of the test set.

- Sign in/out, refresh an expired session, password reset, and verify a valid session can load the user's own shop/profile.
- Create a repair order in Shop A; verify Shop B cannot find it through the board, search, detail route, server functions, Realtime, or direct Supabase API/RLS queries.
- Exercise status guards, technician/bay assignment, DVI submit/send, portal token validity/expiry, approval/rejection, duplicate/partial decisions, and replay.
- Confirm rate limits fail closed if the RPC is unavailable and behave correctly behind the real proxy.
- Confirm staff messages open WhatsApp Web and that application history records link openings without claiming send, delivery, or read receipts.
- Save sanitized evidence (test IDs/results, not tokens or personal data) and rerun after migrations or auth/RLS changes.

No hosted acceptance test has been performed from this local workspace. The owner confirms no staging project exists yet; these tests need a separate staging URL and synthetic test accounts.

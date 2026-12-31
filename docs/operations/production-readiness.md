# ShopOS production-readiness runbook

This runbook separates repository work from Supabase/Cloudflare/GitHub account work. Never paste database passwords, service-role keys, or customer data into chat or commit them.

## Current repository status (1 Jan 2027)

- Local development now launches Node with `--use-system-ca` through the `dev` script. This fixes the local certificate-chain issue without disabling TLS verification.
- The full GitHub CI gate, including Chromium browser workflows, SQL and concurrency checks against a disposable PostgreSQL cluster, passed on `7bcd2cc` (run [53051819755](https://github.com/sdudakiya/inspectos-2/actions/runs/53051819755)). It includes migrations 0046–0048, billing retry receipts, the 100-line invoice regression, and cross-shop invoice denial. The local environment lacks `pg_config`, so the disposable PostgreSQL suite cannot be rerun here.
- GitHub Actions references were updated to `actions/checkout@v7` and `actions/setup-node@v7`. The full gate passed on `f6fc2b6` in [run 98](https://github.com/sdudakiya/inspectos-2/actions/runs/53053755259), with no Node 20 deprecation annotation in the run summary.
- The migration journal contains 48 migrations (0000–0048). A read-only query in Lovable project **Shopos Digital Storefront** on 1 Jan 2027 found six rows in `drizzle.__drizzle_migrations`. Rows 1–5 match migrations 0000–0004; row 6 has `created_at=1798181661890` (2026-12-25 06:54:21.890 UTC) and hash `902c339dbeb37620c099d714bdd26b66e0639b31d180764295dc55a63ce2eb40`, which does not match any checked-in migration file. The hosted catalog confirms receipt RPCs from 0037, 0038, 0040, 0041 and 0042, task/labor/stock tables, the shop role-permission policy, the 0043 failed payment attempt table/function, and 0044 parts action receipt support with 0045 restricting the work receipt RPC to authenticated. Migrations 0046, 0047, and 0048 were applied through the Lovable SQL Editor in order. The live `transition_order` and `operations_action_idempotent` function hashes match the release manifest; anon cannot execute either, authenticated can execute both, and service_role cannot execute the billing wrapper. Full Drizzle ledger reconciliation remains open. The current environment lacks `pg_config`, so local execution is unavailable. The local migration URL is still an HTTPS URL rather than a PostgreSQL URI.
- The Lovable Backups view for **Shopos Digital Storefront** listed daily database snapshots from 17–31 Dec 2026; the newest shown was 31 Dec at 15:59:53 UTC. This confirms that snapshots are listed in the project UI, not that a restore succeeds, that retention meets policy, or that private `dvi-media` objects are recoverable. Restore testing and the complete recovery plan remain open; no restore action was run.
- A fresh read-only SQL Editor review on 31 Dec 2026 returned 35 public base tables with RLS enabled and no `anon` table policies. Inspected policies scope core data and storage paths to `current_shop_id()`; `repair_orders` and `dvi_inspections` expose only SELECT policies. This does not replace hosted two-shop API, Storage, Realtime, or proxy-header denial tests; details are in [hosted catalog review](../audit/09-hosted-catalog-review.md).
- The same review found only two public-schema routines with effective `anon` EXECUTE: the static `role_permissions(app_role)` permission-map helper and `touch_updated_at() RETURNS trigger`. No workflow SECURITY DEFINER function was callable by `anon` in the catalog inventory.
- The GitHub workflow is `.github/workflows/verify.yml`, triggered for pull requests and pushes to `main` and `dev`. Branch protection is unverified.
- The PWA has a manifest, public recovery page, standard icons, and a 128-entry cache for visited fingerprinted app assets. It queues DVI finding/photo edits, appointment bookings, vehicle check-ins, order transitions, repair task changes, labor clock start/stop, parts-request create/update, invoice, payment, refund, invoice void, and failed-payment actions with server validation and idempotent sync. Billing-only staff can sync this outbox, and unchanged action payloads retain their request IDs after uncertain online responses. Billing receipt migrations 0047–0048 are applied in Lovable. It does not cache authenticated app routes, business records, or API responses. A data-free recovery shell and its required public assets are precached at install; production Chromium verifies that cold offline navigation opens the shell. Queued workshop actions require an open app context and server permission verification.
- The checked-in Supabase project reference matches the local project identifiers. The local `LOVABLE_DB_MIGRATION_URL` is still an HTTPS URL, not a PostgreSQL connection URI, so `db:migrate` cannot safely be used until it is replaced locally with the connection string from the Supabase Dashboard.
- The owner previously reported applying migrations 0005 and 0006 in SQL Editor. The current catalog confirms related objects but does not identify those exact migrations in the ledger. Migrations 0037, 0038, 0040, 0041, 0042 and 0043 were run in the selected Lovable SQL Editor; 0044 and 0045 were also applied. The 0043 function source hash and grants were confirmed; its table has RLS, read access only for authenticated users with shop billing permission, and no direct SELECT for anon or service_role. The 0044 work-action receipt function hash matches the repository manifest; `anon` and `service_role` cannot execute it, while authenticated can. Full live-schema parity and ledger reconciliation remain open.
- On 1 Jan 2027, the Lovable project `Shopos Digital Storefront` was opened at Database → Manage → SQL editor. Migrations 0046, 0047, and 0048 ran successfully in order. A read-only post-apply query confirmed the exact release-manifest hashes and effective grants for both changed functions.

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

4. Compare each returned hash with the SHA-256 of the matching checked-in SQL file in `drizzle/migrations/`. The sixth remote row currently has hash `902c339dbeb37620c099d714bdd26b66e0639b31d180764295dc55a63ce2eb40`, which matches none of the checked-in migration files. Do **not** run `npm run db:migrate` until that hash and manual applications are identified against an authoritative migration copy or reviewed schema diff. Do not insert guessed rows or rerun non-idempotent migrations.
5. For each future change, add and review a numbered SQL migration, then apply it in Lovable → the intended ShopOS project → Database → Manage → SQL editor. Apply to a staging project first when one is available, verify the result there, then apply the same reviewed SQL to production. Until the remote ledger is reconciled and a PostgreSQL URI is configured, do not use `npm run db:migrate` against the hosted database. Record the project name, SQL Editor result, and a post-apply catalog or hash query for each hosted change.
6. Add a clean-database bootstrap check to release validation so a fresh staging project can be built from the full migration sequence.

The local migration URL still fails step 2. Hosted SQL-editor inspection, offline receipt migrations 0042 and 0044, failed payment support, parts receipt support, and migrations 0046–0048 are applied in the selected Lovable project. The ledger remains unreconciled. The read-only deployment audit checks both the transition and operations receipt RPC definitions and effective grants; it has not been run against the hosted database after these migrations.

## 2. Separate staging and production

1. Create a distinct Supabase project and hosting environment for staging; never point staging at production data.
2. Bind separate environment variables/secrets to each deployment: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Keep the service-role key server-only. Add a separate migration URI only to the protected migration job.
3. Use synthetic customer, vehicle, repair-order, and staff data in staging. Outbound customer communication is staff-reviewed WhatsApp Web; there is no API sender or inbound webhook to configure.
4. Require `.github/workflows/verify.yml` checks before deployment and confirm branch protection. Add protected GitHub Environments (at minimum staging and production), require approval for production, and scope deployment secrets to the matching environment.
5. Confirm the actual hosting account/domain and deployment command before adding an automated deploy job; the build currently emits a Cloudflare-compatible Nitro bundle, but this repository does not prove which account or domain is deployed.

## 3. Backups and restore drills

1. In Lovable, select the intended ShopOS project and open Database → Manage → Backups. Record the newest snapshot, schedule, retention window, and whether point-in-time recovery is available. The current **Shopos Digital Storefront** view listed daily snapshots from 17–31 Dec 2026, with the newest at 31 Dec 15:59:53 UTC; this is dashboard evidence only.
2. Record an owner and alert path for failed/missed backups. Include database and private `dvi-media` storage objects in the recovery plan; database-only restore does not restore object files.
3. At a defined interval, restore a backup into an isolated recovery/staging project—not over production—and verify logins, RLS, repair orders, DVI media, and portal behavior.
4. Record restore duration and data-loss window, then update the recovery procedure. Do not claim backups are tested based only on a dashboard “success” status.

## 4. Monitoring and proxy headers

1. Configure hosting/Cloudflare and Supabase Auth/Postgres logs, error alerts, uptime checks, and an owner/on-call contact. Alert on repeated auth failures, server errors, rate-limit RPC failures, and backup failures; avoid logging access tokens or customer payloads.
2. The rate limiter reads `cf-connecting-ip`, then `x-real-ip`/`x-forwarded-for`. If the origin is Cloudflare, restrict direct origin access to Cloudflare and ensure the edge overwrites/strips client-supplied forwarding headers. Otherwise, trust only the hosting provider's documented client-IP header. Never treat arbitrary `X-Forwarded-For` as authoritative.
3. Verify from a staging request that the recorded rate-limit subject uses the real client IP and cannot be changed by adding a forged forwarding header.

## 5. Privacy, terms, retention, and deletion

These require product-owner decisions and legal review; do not publish invented legal promises. Before implementation, decide:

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

No hosted acceptance test has been performed from this local workspace; it needs the staging URL and synthetic test accounts.

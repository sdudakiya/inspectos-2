# Manual Supabase rollout: persona workflows (0016)

Use this checklist for the Hostinger + Lovable Cloud setup documented in this repository. The same SQL applies to a directly managed Supabase project. No production migration or deployment has been executed from this workspace.

## 1. Apply the database migration once

Take a database backup and use a coordinated deployment window: migration 0016 requires the new inspection submit/review interface.

Confirm the target project is the application's actual backend. `supabase/config.toml` currently identifies project `lsvbnyeckruyfewkyvdw`; compare this with your deployed application settings. Existing migrations **0000–0015 must already be applied**. If they are not, apply/reconcile the missing migrations in order first. Do not rerun the original schema against an existing database.

Open SQL Editor in the target Supabase Dashboard (or use Lovable's managed database tooling). Paste the **entire contents** of:

`drizzle/migrations/0016_persona_workflows.sql`

Place `BEGIN;` before the file contents and `COMMIT;` after them, then run the whole script once. If it fails, roll back and investigate the error; do not continue by executing individual statements or rerun after a partial application. The migration is not an idempotent setup script.

This creates the workflow tables, indexes, RLS policies, RPCs, review gates and triggers. It also seeds existing branch-operator memberships and repair tasks from the latest authorized estimate. No separate manual grants or direct-write policies are needed. Keep repair orders and inspections read-only to clients.

**Migration history:** SQL Editor does not update Drizzle's migration ledger. If you use `npm run db:migrate`, use that established migration workflow instead of SQL Editor. If you apply SQL manually, record/reconcile that application with your existing migration process before running Drizzle later; do not insert guessed ledger rows. Lovable-managed deployments should use Lovable's migration tooling to retain their managed history.

## 2. Redeploy the privileged backend

Deploy `supabase/functions/customer-portal/index.ts` with **all** of `supabase/functions/_shared/`, including the new `customer-workflows.ts` and updated `staff-service.ts`. Do not paste only `index.ts` into a function editor without its imported dependencies.

Preserve `[functions.customer-portal] verify_jwt = false` from `supabase/config.toml`. The handler protects requests with `x-backend-secret` and verifies staff JWTs for staff-only actions; public database approval/conversation RPCs must remain service-role-only.

Existing Cloud secrets:

- `HOSTINGER_BACKEND_SECRET`: the same private value configured on Hostinger; at least 32 characters. Keep the existing value unless deliberately rotating both sides together.
- `APP_ORIGIN=https://inspectos.kalindimarketing.com` (replace only if your real production domain differs).
- Keep the platform-managed Supabase credentials in Cloud. Do not expose them to browser code.

If Hostinger sets `HOSTINGER_BACKEND_URL` to a **Lovable hosted API route**, update and publish that route too. It must support the new outer action `customer_workflow`, with nested actions `conversation`, `replacement`, `collection`, and `billing`, using the same implementation as the repository's `customer-portal` handler. Redeploying an Edge Function alone will not update a separately configured API route.

You can give Lovable this instruction after syncing the commit:

> Apply the missing migration 0016_persona_workflows.sql after confirming migrations 0000–0015 are already present, preserving managed migration history. Redeploy customer-portal with every _shared dependency. If our Hostinger bridge uses a hosted API route, update and publish it with the same customer_workflow action and nested conversation/replacement/collection/billing contract. Preserve the shared-secret check, staff JWT checks, verify_jwt=false configuration, and service-only database grants. Keep the existing secret and APP_ORIGIN. Run docs/implementation/verify-persona-workflows.sql after migration and report any failing check.

## 3. Configure Auth

In **Authentication → URL Configuration**, retain your existing production Site URL and allow these redirect URLs:

- `https://inspectos.kalindimarketing.com/board`
- `https://inspectos.kalindimarketing.com/reset-password`
- `https://inspectos.kalindimarketing.com/customer`

Use your actual domain if different. In the Email provider settings, keep signups and email confirmation enabled. Customer history is granted only to an authenticated user with a confirmed email matching the shop's customer record. The customer account page sends verification/reset emails through your existing Supabase Auth email configuration; verify that sending works for real customer email addresses.

## 4. Verify the database

Run the full contents of `docs/implementation/verify-persona-workflows.sql` in SQL Editor. It is read-only: it checks the ten new tables, RLS, required columns, RPC grants and critical function hashes, then reports success or raises a specific failure. It does not repair or modify a failed deployment.

For a directly managed database with reconciled Drizzle history, you can additionally run `npm run audit:deployment` with `DEPLOY_DATABASE_URL` set privately. That audit includes migration-ledger validation; a successful SQL Editor verification does not imply the ledger was reconciled.

## 5. Deploy the matching application

On Hostinger, rebuild this source with the existing **real public** Supabase settings, then restart the Node app:

```sh
bun install --frozen-lockfile --ignore-scripts
npm run build:node
npm run start:node
```

Keep `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `HOSTINGER_BACKEND_SECRET` and any existing `HOSTINGER_BACKEND_URL` consistent with Cloud. Do not deploy the workspace's `.output` build, which was tested using public placeholder values.

After signing in, review **Settings → Shop**: appointment capacity and collection opening/closing hours. Defaults are four concurrent appointments and daily collection from 09:00–18:00 in the shop timezone. Add/correct a customer's own email through their order's **Follow-ups & questions → Customer account email** to enable verified-email history.

Smoke-test one synthetic repair: submit → advisor review → publish → customer decisions → advisor acknowledgment → repair tasks/labor → QC. Also test parts receiving, an invoice/payment/refund, an appointment conflict, customer collection and branch switching.

No new storage buckets, cron schedules, Meta credentials or payment-provider secrets are required for this release. Follow-up scheduling creates in-app work; WhatsApp remains manual click-to-chat.

References: [Supabase function deployment](https://supabase.com/docs/guides/functions/deploy), [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [email/password authentication](https://supabase.com/docs/guides/auth/passwords).

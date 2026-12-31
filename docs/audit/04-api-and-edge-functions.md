# 04 — APIs, server functions, and integrations

## Current API shape

No Supabase Edge Function tree is checked into this repository. The app uses TanStack Start server functions plus Supabase Auth, Postgres RPCs, Storage, and Realtime. Runtime deployment and managed Cloud bridge state require hosted verification. [Supabase config](../../supabase/config.toml) · [shop functions](../../src/api/shop.functions.ts) · [portal functions](../../src/api/portal.functions.ts)

Authenticated server functions validate inputs and the user's JWT, then use a user-scoped Supabase client so database RLS remains authoritative. Workflow changes call guarded PostgreSQL functions rather than writing `repair_orders` or `dvi_inspections` directly. Portal access uses random customer tokens and service-role database operations. [Auth middleware](../../src/integrations/supabase/auth-middleware.ts) · [workflow functions](../../drizzle/migrations/0036_repair_labor_and_blocked_queue.sql)

| Area               | Current entry points                                                                                                                                                            | Boundary                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shop workflow      | `transitionOrder`, `quickAddOrder`, `sendInspection`, `createServiceLink`, `assignAdvisor`, `updateProfile`, and staff invitations.                                             | Staff JWT plus database permissions/RLS; workflow state changes use SQL functions.                                                                                                                                                                                  |
| WhatsApp Web       | `recordWhatsAppOpening` records an authorized link-opening action after resolving the order in the caller's shop. The browser opens a `wa.me` link and staff sends it manually. | Customer opt-in and `messages.send` permission are required. A link opening is not recorded as delivery. No provider send API or inbound webhook is present. [Function](../../src/api/shop.functions.ts) · [button](../../src/components/ro/WhatsAppLinkButton.tsx) |
| Customer portal    | `getPortal` resolves an expiring random token; `authorizePortal` validates decisions, typed/electronic consent, and approval evidence.                                          | Public bearer token; service-role access remains server-only and database RPCs enforce validity and exact decisions. [Portal](../../src/api/portal.functions.ts)                                                                                                    |
| Customer workflows | Customer account, feedback, questions, collection, and replacement-link operations.                                                                                             | Server-side input validation, token or authenticated customer session, per-shop database checks, and rate limits. [Customer workflows](../../src/api/customer-workflows.functions.ts)                                                                               |
| Service documents  | Secure upload and metadata operations.                                                                                                                                          | Staff authentication, file validation, shop-scoped database access, and private storage. [Documents](../../src/api/documents.functions.ts)                                                                                                                          |

## Rate limits and security

Public portal reads and approvals, plus customer workflow endpoints, use a database-backed rate limiter. It derives a source-IP value from request headers, so production must configure the trusted proxy to overwrite/strip forwarded headers and apply gateway-level limits. Hosted behavior has not been checked. [Rate limiter](../../src/api/rate-limit.server.ts) · [portal calls](../../src/api/portal.functions.ts) · [migration](../../drizzle/migrations/0005_security_limits_and_staff_activation.sql)

The removed `/api/public/webhooks/whatsapp` route is not in the generated route tree and has a routing regression test. The database still contains historical provider fields and `webhook_events` schema for compatibility; no current app path reads or writes them.

## WhatsApp communication boundary

Outbound messages are prepared as customer-approved, staff-reviewed WhatsApp Web links. Link openings are saved to message history with the `simulated` database status plus action metadata so the app does not assert that WhatsApp sent or delivered a message. There is no Meta WhatsApp Business API integration, inbound message processing, or webhook. [Templates](../../src/lib/whatsapp-templates.ts) · [link builder](../../src/lib/whatsapp-links.ts) · [opening history](../../src/api/shop.functions.ts)

## Deployment verification still needed

- Confirm the deployed server bridge and credentials against the current source.
- Verify all migrations/functions, grants, RLS, storage policies, and rate-limit behavior in staging.
- Test two-shop isolation through each authenticated and public route.
- Test trusted proxy headers and gateway limits from the actual hosting path.
- Confirm server-only secrets never appear in browser assets.

No hosted endpoint was queried for this report. See the [production readiness runbook](../operations/production-readiness.md).

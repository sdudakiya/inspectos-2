# Hosted Supabase catalog review

Read-only inspection of Lovable project **Shopos Digital Storefront** on 31 December 2026. Queries ran in Lovable's Database → Manage → SQL editor. No rows or schema objects were changed.

## Public tables and RLS

- `pg_class` / `pg_attribute` inventory returned 35 public base tables. Every table has row level security enabled. None has `FORCE ROW LEVEL SECURITY` enabled.
- `pg_policies` aggregation returned no policies assigned to `anon` for any of the 35 tables. `api_rate_limits` and `webhook_events` have no policies; RLS therefore denies direct access through ordinary roles unless other grants or privileged server paths are involved.
- The other 33 tables have one or more authenticated policies. Inspected business policies scope rows with `current_shop_id()` and relevant permissions. `repair_orders` and `dvi_inspections` each have only a SELECT policy, so client writes remain unavailable.
- `app_role_permissions` has a SELECT policy limited to the current workspace role or users with `roles.manage`.
- The complete table-and-column inventory was visible in the SQL editor result, including `payment_attempts`, the offline receipt-related business tables, and their newer columns. This was not a full column-by-column comparison against every migration in the repository.

## Storage policies

The `storage.objects` policy inventory returned four authenticated policies:

- DVI media SELECT, INSERT, and DELETE are limited to the `dvi-media` bucket and an object path beginning with the caller's current shop ID. Upload and delete also require `dvi.edit`.
- Service document SELECT is limited to the `service-documents` bucket and current shop path.

No client UPDATE policy or service-document write policy appeared in this inventory. Those operations may be provided by server-side paths; this query does not verify those paths or bucket visibility/configuration.

## Public function privileges

The `has_function_privilege('anon', oid, 'EXECUTE')` inventory returned two public-schema routines. `role_permissions(app_role)` is a SECURITY DEFINER SQL function that returns the enabled permission names for the supplied enum role; this is the static role map used by the app. The other is `touch_updated_at() RETURNS trigger`, a trigger helper rather than a normal RPC. No business or workflow SECURITY DEFINER function was executable by `anon` in this catalog check. Authenticated users can execute the protected workflow functions, and the service-role receipt grant for `operations_action_idempotent` remains revoked as recorded in the deployment runbook.

## What this establishes and what remains open

This establishes that the inspected hosted project currently has a broad public table inventory, RLS enabled throughout, no anonymous table policies, shop-scoped authenticated policies on the inspected business data, read-only client policies for repair orders and inspections, shop-path-scoped storage policies for DVI media and service document reads, and no anonymous execute grant on a business or workflow SECURITY DEFINER function.

It does not prove policy behavior for two real authenticated users in separate shops, absence of other SQL grants, PostgREST denial responses, Realtime filtering, signed URL behavior, storage bucket privacy, trusted proxy behavior, complete migration parity, or backup and restore readiness. The Lovable Backups view lists daily database snapshots, but restore success and private storage recovery are unverified. The Drizzle ledger still has one hash that does not match a current migration file. Keep the existing warning against automated migrations or guessed ledger reconciliation until the full schema and history are compared against an authoritative copy.

## Live SQL-level two-shop RLS probe (1 Jan 2027)

In the Lovable SQL Editor for **Shopos Digital Storefront**, a read-only transaction set the local role to `authenticated` and supplied each of two existing active users' JWT subject claims in turn. Each user could see a repair order in their own shop. For each user, an order and customer scoped to the other shop were invisible. Both transactions ended with `ROLLBACK`; no rows or schema objects were changed. This verifies the database role and RLS behavior for those read paths on the checked project. It does not exercise an actual Supabase Auth session, PostgREST, branch access, direct workflow mutations, Storage object requests, Realtime, or proxy behavior; synthetic staging users and API-level checks remain release work.

The same SQL Editor session reconfirmed six migration ledger rows: the first five hashes match checked-in migrations 0000–0004, while the sixth remains unmatched. The 35 public base tables still had RLS enabled, and the `dvi-media` and `service-documents` storage buckets were both marked private. The Backups view still listed daily snapshots through 31 Dec 2026 at 15:59:53 UTC; it showed no restore result.

## Live migration 0051 and security guard verification (1 Jan 2027)

After CI run 119 passed on `a406e90`, migration 0051 was applied through the Lovable SQL Editor. A read-only post-apply query found the new unique indexes on `(id, shop_id)` for customers, vehicles, and status pipelines. The new vehicle/customer and repair-order customer/vehicle/status composite foreign keys all report `convalidated = true`. The exact SQL SHA-256 `9a1f8e0565fa35983583b9db7e712a5c2248625b5f9b2e56c162861edbd560d5` was then inserted into `drizzle.__drizzle_migrations` with the journal timestamp `1798765359000`; a follow-up query verified it as row 7. Row 6 remains unmatched.

The same session found live evidence-protection triggers `protect_finding`, `protect_media`, and `protect_inspection_object`, whose guard function definitions contain the published-evidence rejection. Effective grants deny both `anon` and `authenticated` execution of `portal_authorize_public`, `portal_authorize`, and `consume_api_rate_limit`; `service_role` has execute. Disposable database regressions additionally reject deletion of published evidence and direct use of those privileged functions. These checks supersede the 17 Nov 2026 F01/F02 findings, but do not prove the full hosted acceptance-test matrix.

## Live cross-shop reference consistency (1 Jan 2027)

A read-only aggregate query checked 19 existing relationship paths for mismatched `shop_id` values: vehicle/customer; repair-order customer, vehicle and status; inspection/order and template; DVI item/inspection and media/item; invoice/order and payment/invoice; message/customer and message/order; appointment/order, customer and vehicle; service-document/order; work-task/order; labor-entry/order; and part-request/order. All 19 mismatch counts were zero. This is a snapshot of existing rows. It does not add database constraints or prove future writes, and it does not cover every foreign key in the schema.

## Live migration 0052 verification (1 Jan 2027)

Migration 0052 was applied through Lovable → **Shopos Digital Storefront** → Database → SQL editor after the full CI gate passed. A read-only catalog query returned 27 expected composite foreign keys present, all 27 validated, all eight supporting unique indexes present, and zero replaced single-column constraints remaining. The migration SHA-256 `67e19b7a69b7cae61312e4fc2162713f99beccdd32c586b474c6eb2bd5e6af03` with journal timestamp `1798765359001` was inserted into `drizzle.__drizzle_migrations` and read back as row 8. This adds same-shop integrity for operational references while keeping the documented `ON DELETE` behavior, including column-specific `SET NULL` on optional links. It does not resolve ledger row 6. The remaining profile references are classified below.

## Remaining same-shop foreign-key candidates (1 Jan 2027)

A fresh catalog inventory found 15 single-column foreign keys between tables that both carry `shop_id`, all targeting `profiles`: appointment collector; branch-access user; DVI advisor acknowledger, reviewer, and technician; labor-entry user; message sender; payment-attempt and payment-record actor; repair-order technician, creator, and service advisor; service-document and service-update authors; and work-task completer. A live aggregate check found two cross-shop `branch_access.user_id` rows and zero cross-shop rows for the other 14 paths.

These 15 references are intentionally excluded from migration 0052. `profiles.shop_id` is the user's current shop and is changed by the `select_branch` workflow; `branch_access` explicitly links an operator to both parent and branch shops. Enforcing `(profile_id, shop_id)` on these actor or assignment references would make historical activity incompatible with a later branch switch and would reject valid organization-level access. Combined with migration 0052's 27 operational same-shop references, this classifies the full 42-candidate inventory. The 14 zero-mismatch counts are a snapshot, not evidence that those profile references should be constrained.

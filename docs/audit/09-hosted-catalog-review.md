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

## What this establishes and what remains open

This establishes that the inspected hosted project currently has a broad public table inventory, RLS enabled throughout, no anonymous table policies, shop-scoped authenticated policies on the inspected business data, read-only client policies for repair orders and inspections, and shop-path-scoped storage policies for DVI media and service document reads.

It does not prove policy behavior for two real authenticated users in separate shops, absence of other SQL grants, PostgREST denial responses, Realtime filtering, signed URL behavior, storage bucket privacy, trusted proxy behavior, complete migration parity, or backup and restore readiness. The Drizzle ledger still has one hash that does not match a current migration file. Keep the existing warning against automated migrations or guessed ledger reconciliation until the full schema and history are compared against an authoritative copy.

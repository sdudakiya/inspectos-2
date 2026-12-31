# ShopOS administration release

The application, Cloud customer-portal function and migration 0028 belong to the same release. The live maintainer reported applying 0027 manually. Do not run 0027 again. Manual SQL execution may leave the Drizzle journal behind the database. Reconcile that ledger against verified schema and function hashes before using an automated migrator.

## Before cutover

1. Restore a backup into a disposable project. Check that 0027 created the private shop_admin schema, the public workspace functions and the initial role revision. Keep shop_admin out of the Supabase exposed schema list.
2. Run the read-only membership comparison in admin-console-preflight.sql with an administrative database connection. Investigate unexpected omissions, inactive users and role differences. Record current branch access, active sessions, open labor and outstanding invitations.
3. Run drizzle/migrations/0028_console_workflows.sql once on the copy. Run the read-only verify-ux-workflow-guards.sql and the deployment audit against that project. Resolve any difference before cutover.
4. Deploy the matching application and the updated customer-portal Edge Function to the test environment. Verify that the gateway passes x-shop-id and x-support-id to PostgREST and server functions. Confirm Auth permits the intended sign-in and confirmation return URLs. Verify TOTP enrollment and recovery before enforcing MFA.
5. Test the flows below with synthetic accounts. Record the restore point and verify the backup can actually be restored.

## Production sequence

Pause workshop writes during the coordinated update. Apply 0028 once manually and publish the matching app and customer-portal function together. The old branch switch and direct role setter lose their authenticated grants in 0028. An older client cannot perform these operations after cutover. Check the release verification script, new function grants, sign-in and one read per authorized role before reopening writes. Never put a service role credential in a browser.

## Acceptance checks

- Sign in as an Application Manager. Verify /admin, account directory, access preview and the link back to workspaces. Confirm a shop owner is denied the global directory and publish action.
- Create an organization, configure its shop, create an invitation and copy the link. Confirm that the verified recipient can redeem it once. Try an unrelated address and an expired link. Verify an existing membership survives.
- Open two /app/{shopId}/board tabs under the same login. Test a different role in each and a shared repair order URL. Verify cross-shop records cannot be read by swapping identifiers. Suspend a branch, then an organization, then the account. Confirm one reinstatement cannot remove another block.
- Review global changes, save a draft, inspect gains and losses, publish with a reason and restore the previous version as a new draft. Exercise an intervening edit from another manager.
- Start support from a shop drawer. Verify the reason, target, countdown, extension, expiry, exit and owner history. Test a failed mutation, signed media and a second open tab. Inspect administrator audit records without exposing customer content.
- Compare shop invoices and net payments against Analytics. Use two currencies, a missing rate, a refund and a void. Rates are entered manually in Financial settings as dated currency pairs. Audit activity measures recorded events, not logins.
- Test every enabled integration against a sandbox recipient. No real email or WhatsApp delivery is needed for local tests. Keep secrets in provider configuration.
- Try disabling scheduling with an existing booking. Verify new bookings are rejected and existing work can finish or cancel. Check inspection requirements before disabling inspections. Existing mandatory guards must remain enforced.

## Recovery

If the checks fail, keep writes paused. Before new writes, restore the verified database snapshot with its matching web and Edge builds. Once new memberships or permissions exist, preserve the event history and reconcile post-cutover changes before a restore. A forward fix may be safer because the older profile model cannot represent multiple memberships. A role version restore changes policy, not the database schema.

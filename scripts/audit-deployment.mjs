// Read-only preflight; never modifies migration ledgers or application data.
import postgres from "postgres";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
if (!process.env.DEPLOY_DATABASE_URL)
  throw new Error("Set DEPLOY_DATABASE_URL to the database connection to audit.");
const sql = postgres(process.env.DEPLOY_DATABASE_URL, { max: 1, onnotice: () => {} });
try {
  const expectedFunctions = JSON.parse(
    await readFile("docs/implementation/database-function-hashes.json", "utf8"),
  );
  const report = await sql.begin("read only", async (tx) => {
    const journal = JSON.parse(await readFile("drizzle/migrations/meta/_journal.json", "utf8"));
    const expected = await Promise.all(
      journal.entries.map(async (entry) => ({
        tag: entry.tag,
        when: entry.when,
        hash: createHash("sha256")
          .update(await readFile(`drizzle/migrations/${entry.tag}.sql`))
          .digest("hex"),
      })),
    );
    const [{ ledger }] =
      await tx`SELECT to_regclass('drizzle.__drizzle_migrations')::text AS ledger`;
    const applied = ledger
      ? await tx.unsafe(
          "SELECT hash,created_at::text FROM drizzle.__drizzle_migrations ORDER BY created_at",
        )
      : [];
    const grants =
      await tx`SELECT p.proname AS function,pg_get_function_identity_arguments(p.oid) AS arguments,
    has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
    has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
    has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('portal_get','portal_authorize','portal_authorize_public','authorize_estimate','portal_resolve','portal_order','portal_documents','consume_api_rate_limit','portal_conversation','request_replacement_link','portal_collection','portal_billing') ORDER BY p.proname`;
    const workflowGrants =
      await tx`SELECT p.proname AS function,pg_get_function_identity_arguments(p.oid) AS arguments,
    has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
    has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
    has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('transition_order_idempotent','operations_action_idempotent') ORDER BY p.proname`;
    const tables =
      await tx`SELECT c.relname AS table,c.relrowsecurity AS rls FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('service_links','service_updates','service_documents','dvi_items','dvi_media','repair_orders','dvi_inspections','work_tasks','labor_entries','part_requests','followups','appointments','service_conversations','invoices','payment_records','branch_access','stock_movements') ORDER BY c.relname`;
    const buckets =
      await tx`SELECT id,public,file_size_limit,allowed_mime_types FROM storage.buckets WHERE id IN ('dvi-media','service-documents') ORDER BY id`;
    const sourceHashes =
      await tx`SELECT p.proname AS function,pg_get_function_identity_arguments(p.oid) AS arguments,p.prosrc AS source
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('portal_get','portal_authorize','dvi_start','guard_archived_inspection','dvi_send','save_dvi_item','guard_inspection_evidence','guard_inspection_object','operations_action','operations_action_idempotent','transition_order','transition_order_idempotent','manage_branch','customer_services','portal_collection','portal_billing','portal_conversation','request_replacement_link','guard_work_completion','sync_approved_work','schedule_estimate_followup','invalidate_inspection_review','guard_issued_invoice_totals','guard_schedule_settings','record_parts_stock','schedule_service_feedback','create_dvi_finding','work_queue_page','repair_context','stock_balances','admin_change') ORDER BY p.proname`;
    return {
      checkedAt: new Date().toISOString(),
      mode: "read-only",
      ledgerPresent: !!ledger,
      migrations: expected.map((e) => ({
        tag: e.tag,
        sha256: e.hash,
        recorded: applied.some((a) => a.hash === e.hash),
        timestampMatches: applied.some(
          (a) => a.hash === e.hash && String(a.created_at) === String(e.when),
        ),
      })),
      unknownLedgerHashes: applied
        .filter((a) => !expected.some((e) => e.hash === a.hash))
        .map((a) => a.hash),
      grants,
      workflowGrants,
      tables,
      buckets,
      functionHashes: sourceHashes.map(({ source, ...entry }) => ({
        ...entry,
        sha256: createHash("sha256").update(source).digest("hex"),
      })),
    };
  });
  console.log(JSON.stringify(report, null, 2));
  const restricted =
    report.grants.length === 12 &&
    report.grants.every((g) => !g.anon_execute && !g.authenticated_execute && g.service_execute);
  if (
    !report.ledgerPresent ||
    report.migrations.some((m) => !m.recorded || !m.timestampMatches) ||
    report.unknownLedgerHashes.length ||
    !restricted ||
    report.tables.length !== 17 ||
    report.tables.some((t) => !t.rls) ||
    report.buckets.length !== 2 ||
    report.buckets.some((b) => b.public) ||
    report.workflowGrants.length !== 2 ||
    report.workflowGrants.some(
      (g) => g.anon_execute || !g.authenticated_execute || g.service_execute,
    ) ||
    report.functionHashes.length !== 30 ||
    report.functionHashes.some(
      (fn) =>
        !expectedFunctions.some(
          (expected) =>
            expected.function === fn.function &&
            expected.arguments === fn.arguments &&
            expected.sha256 === fn.sha256,
        ),
    )
  )
    process.exitCode = 2;
} catch (error) {
  console.error("Deployment audit failed:", error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await sql.end();
}

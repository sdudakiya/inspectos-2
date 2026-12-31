-- Forward repair-order transitions cannot skip configured pipeline stages.
-- Run only with the disposable scripts/test-database.sh fixture.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF;
 RAISE NOTICE 'PASS: %',label;
END $$;
CREATE FUNCTION pg_temp.reject(query text,label text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN
   EXECUTE query;
 EXCEPTION WHEN OTHERS THEN
   IF SQLERRM IS DISTINCT FROM expected THEN RAISE; END IF;
   RAISE NOTICE 'PASS: %',label;
   RETURN;
 END;
 RAISE EXCEPTION 'FAIL: % (call succeeded)',label;
END $$;

INSERT INTO auth.users(id,email,raw_user_meta_data)
 VALUES('90000000-0000-4000-8000-000000000046','transition-sequence@example.invalid','{"shop_name":"Transition sequence"}');
SET request.jwt.claim.sub='90000000-0000-4000-8000-000000000046';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
SELECT quick_add_order('{"customer":{"firstName":"Sequence","lastName":"Test","phoneMobile":"+14155552670"},"vehicle":{"year":2021,"make":"Toyota","model":"Corolla"}}') AS ro \gset
SELECT id AS next_status FROM status_pipelines WHERE shop_id=:'shop' AND status_code='DVI_INSPECTION' \gset
SELECT id AS skipped_status FROM status_pipelines WHERE shop_id=:'shop' AND status_code='COMPLETED_READY' \gset
RESET ROLE;
UPDATE repair_orders SET status_updated_at=now()-interval '1 hour' WHERE id=:'ro';
SET ROLE authenticated;

SELECT pg_temp.reject(format('SELECT transition_order(%L,%L,p_qc_signoff=>true)',:'ro',:'skipped_status'),
 'a forward transition cannot skip inspection, parts, labor, and quality stages','WORKFLOW_STEP_REQUIRED');
SELECT pg_temp.assert_true((SELECT current_status_id=(SELECT id FROM status_pipelines WHERE shop_id=:'shop' AND status_code='CHECKED_IN')
 AND row_version=1 FROM repair_orders WHERE id=:'ro')
 AND NOT EXISTS(SELECT 1 FROM audit_events WHERE repair_order_id=:'ro' AND event_type='STATUS_TRANSITION'),
 'rejected stage skip does not mutate the repair order or audit log');
SELECT transition_order(:'ro',:'next_status');
SELECT pg_temp.assert_true((SELECT current_status_id=:'next_status' AND row_version=2 FROM repair_orders WHERE id=:'ro'),
 'moving to the next configured stage succeeds');
ROLLBACK;

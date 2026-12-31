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
   IF SQLERRM<>expected THEN RAISE; END IF;
   RAISE NOTICE 'PASS: %',label;
   RETURN;
 END;
 RAISE EXCEPTION 'FAIL: % (call succeeded)',label;
END $$;
INSERT INTO auth.users(id,email,raw_user_meta_data)
 VALUES('90000000-0000-4000-8000-000000000010','offline-transition@example.invalid','{"shop_name":"Offline transition"}');
SET request.jwt.claim.sub='90000000-0000-4000-8000-000000000010';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
SELECT quick_add_order('{"customer":{"firstName":"Offline","lastName":"Transition","phoneMobile":"+14155552670"},"vehicle":{"year":2021,"make":"Honda","model":"Civic"}}') AS order_id \gset
SELECT id AS target FROM status_pipelines
 WHERE shop_id=:'shop' AND id<>(SELECT current_status_id FROM repair_orders WHERE id=:'order_id')
   AND NOT is_terminal AND NOT requires_parts_vendor AND NOT requires_dvi_complete
 ORDER BY step_order LIMIT 1 \gset
SELECT row_version AS version FROM repair_orders WHERE id=:'order_id' \gset
SELECT gen_random_uuid() AS request \gset
SELECT transition_order_idempotent(:'request',:'order_id',:'target',:'version'::int,NULL,NULL,false,'Diagnosis note') AS first_result \gset
SELECT pg_temp.assert_true(
 transition_order_idempotent(:'request',:'order_id',:'target',:'version'::int,NULL,NULL,false,'Diagnosis note')=:'first_result'::jsonb
 AND (SELECT row_version=:'version'::int+1 AND current_status_id=:'target' FROM repair_orders WHERE id=:'order_id')
 AND (SELECT count(*)=1 FROM audit_events WHERE repair_order_id=:'order_id' AND event_type='STATUS_TRANSITION'),
 'retry returns the original transition without applying it twice'
);
SELECT pg_temp.reject(format(
 'SELECT transition_order_idempotent(%L,%L,%L,%s,NULL,NULL,false,%L)',
 :'request',:'order_id',:'target',:'version', 'Changed note'
),'transition request ID cannot be reused for changed details','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.offline_transition_receipts',
 'transition retry receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
RESET ROLE;
INSERT INTO auth.users(id,email,raw_user_meta_data)
 VALUES('90000001-0000-4000-8000-000000000011','offline-transition-other@example.invalid','{"shop_name":"Other transition shop"}');
SET request.jwt.claim.sub='90000001-0000-4000-8000-000000000011';
SET ROLE authenticated;
SELECT pg_temp.reject(format(
 'SELECT transition_order_idempotent(%L,%L,%L,%s,NULL,NULL,false,%L)',
 gen_random_uuid(),:'order_id',:'target',:'version','Other shop attempt'
),'cross-shop user cannot transition another shop order','NOT_FOUND');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(
 (SELECT row_version=:'version'::int+1 FROM repair_orders WHERE id=:'order_id'),
 'cross-shop transition attempt leaves order version unchanged'
);
SELECT pg_temp.assert_true(
 (SELECT count(*)=1 FROM audit_events WHERE repair_order_id=:'order_id' AND event_type='STATUS_TRANSITION'),
 'cross-shop transition attempt leaves audit history unchanged'
);
ROLLBACK;

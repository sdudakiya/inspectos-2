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
 VALUES('92000000-0000-4000-8000-000000000010','offline-work@example.invalid','{"shop_name":"Offline work"}');
SET request.jwt.claim.sub='92000000-0000-4000-8000-000000000010';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
SELECT quick_add_order('{"customer":{"firstName":"Offline","lastName":"Work","phoneMobile":"+14155552670"},"vehicle":{"year":2021,"make":"Honda","model":"Civic"}}') AS order_id \gset
RESET ROLE;
INSERT INTO labor_entries(shop_id,repair_order_id,user_id,started_at)
 VALUES(:'shop',:'order_id','92000000-0000-4000-8000-000000000010',clock_timestamp());
SET ROLE authenticated;
SELECT gen_random_uuid() AS request \gset
SELECT operations_action_idempotent(:'request','clock_stop',:'order_id','{"note":"Offline shift ended"}') AS first_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'request','clock_stop',:'order_id','{"note":"Offline shift ended"}')=:'first_result'::jsonb,
 'retry returns the original labor result'
);
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 :'request','clock_stop',:'order_id','{"note":"Changed note"}'
),'repair request ID cannot be reused with changed details','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.offline_work_action_receipts',
 'repair retry receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 gen_random_uuid(),'task',:'order_id','{"state":"done"}'
),'unsupported repair action is rejected','VALIDATION_FAILED');
RESET ROLE;
SELECT id AS entry_id,stopped_at AS stopped FROM labor_entries
 WHERE repair_order_id=:'order_id' AND user_id='92000000-0000-4000-8000-000000000010' \gset
SELECT pg_temp.assert_true(
 (SELECT count(*)=1 AND bool_and(stopped_at=:'stopped'::timestamptz) FROM labor_entries WHERE repair_order_id=:'order_id' AND user_id='92000000-0000-4000-8000-000000000010'),
 'retry does not change the stopped clock'
);
INSERT INTO auth.users(id,email,raw_user_meta_data)
 VALUES('92000001-0000-4000-8000-000000000011','offline-work-other@example.invalid','{"shop_name":"Other offline work"}');
SET request.jwt.claim.sub='92000001-0000-4000-8000-000000000011';
SET ROLE authenticated;
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 gen_random_uuid(),'clock_stop',:'order_id','{"note":"Cross shop"}'
),'cross-shop user cannot stop another shop clock','NOT_FOUND');
RESET ROLE;
SELECT pg_temp.assert_true(
 (SELECT stopped_at=:'stopped'::timestamptz FROM labor_entries WHERE id=:'entry_id'),
 'cross-shop repair request leaves labor unchanged'
);
ROLLBACK;

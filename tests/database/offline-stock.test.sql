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
 VALUES('91000000-0000-4000-8000-000000000010','offline-stock@example.invalid','{"shop_name":"Offline stock"}');
SET request.jwt.claim.sub='91000000-0000-4000-8000-000000000010';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
SELECT gen_random_uuid() AS request \gset
SELECT adjust_stock_idempotent(:'request','{"sku":"PAD-1","title":"Brake pads","quantity":4,"note":"Opening count"}') AS first_result \gset
SELECT pg_temp.assert_true(
 adjust_stock_idempotent(:'request','{"sku":"PAD-1","title":"Brake pads","quantity":4,"note":"Opening count"}')=:'first_result'::jsonb
 AND (SELECT count(*)=1 AND sum(quantity)=4 FROM stock_movements WHERE shop_id=:'shop' AND sku='PAD-1'),
 'stock adjustment retry returns the receipt without duplicating movement'
);
SELECT pg_temp.reject(format(
 'SELECT adjust_stock_idempotent(%L,%L::jsonb)', :'request',
 '{"sku":"PAD-1","title":"Brake pads","quantity":5,"note":"Opening count"}'
),'stock request ID cannot be reused for changed details','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.offline_stock_receipts',
 'stock retry receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
RESET ROLE;
INSERT INTO auth.users(id,email,raw_user_meta_data)
 VALUES('91000001-0000-4000-8000-000000000011','offline-stock-other@example.invalid','{"shop_name":"Other stock shop"}');
SET request.jwt.claim.sub='91000001-0000-4000-8000-000000000011';
SET ROLE authenticated;
SELECT current_shop_id() AS other_shop \gset
SELECT adjust_stock_idempotent(:'request','{"sku":"PAD-1","title":"Brake pads","quantity":2,"note":"Other shop count"}');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(
 (SELECT count(*)=1 AND sum(quantity)=4 FROM stock_movements WHERE shop_id=:'shop' AND sku='PAD-1')
 AND (SELECT count(*)=1 AND sum(quantity)=2 FROM stock_movements WHERE shop_id=:'other_shop' AND sku='PAD-1'),
 'same request ID remains isolated to each shop'
);
ROLLBACK;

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
 VALUES('90000000-0000-4000-8000-000000000009','offline-checkin@example.invalid','{"shop_name":"Offline check-in"}');
SET request.jwt.claim.sub='90000000-0000-4000-8000-000000000009';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
SELECT gen_random_uuid() AS request \gset
SELECT jsonb_build_object(
 'customer',jsonb_build_object('firstName','Offline','lastName','Advisor','phoneMobile','+14155552671','email','','whatsappOptIn',false),
 'vehicle',jsonb_build_object('year',2022,'make','Toyota','model','Corolla','vin',''),
 'concern','Offline intake','waitType','dropoff'
) AS payload \gset
SELECT checkin_order_idempotent(:'request',:'payload'::jsonb) AS order_id \gset
SELECT pg_temp.assert_true(
 checkin_order_idempotent(:'request',:'payload'::jsonb)=:'order_id'
 AND (SELECT count(*)=1 FROM repair_orders WHERE shop_id=:'shop' AND concern='Offline intake'),
 'check-in retry returns the same repair order without duplicate customer or vehicle'
);
SELECT pg_temp.reject(format(
 'SELECT checkin_order_idempotent(%L,jsonb_set(%L::jsonb,''{concern}'',''"Changed concern"''::jsonb))',
 :'request',:'payload'
),'check-in request ID cannot be reused for changed details','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.offline_checkin_receipts',
 'check-in retry receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
ROLLBACK;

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
 VALUES('90000000-0000-4000-8000-000000000009','offline-booking@example.invalid','{"shop_name":"Offline booking"}');
SET request.jwt.claim.sub='90000000-0000-4000-8000-000000000009';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
UPDATE shops SET country_code='US',currency_code='USD',locale='en-US',distance_unit='mi'
 WHERE id=:'shop';
SELECT gen_random_uuid() AS request \gset
SELECT book_appointment(:'request',jsonb_build_object(
 'title','Offline service','phone','+14155552671','kind','service',
 'startsAt',now()+interval '5 days 10 hours',
 'endsAt',now()+interval '5 days 11 hours',
 'promisedPickupAt',null
)) AS appointment \gset
UPDATE shops SET feature_flags=feature_flags||'{"appointment_capacity":1}' WHERE id=:'shop';
SELECT pg_temp.assert_true(
 book_appointment(:'request',jsonb_build_object(
  'title','Offline service','phone','+14155552671','kind','service',
  'startsAt',now()+interval '5 days 10 hours',
  'endsAt',now()+interval '5 days 11 hours',
 'promisedPickupAt',null
 ))=:'appointment'
 AND (SELECT count(*)=1 FROM appointments WHERE shop_id=:'shop'),
 'retry returns the original appointment without a duplicate or capacity check'
);
SELECT pg_temp.reject(format(
 'SELECT book_appointment(%L,jsonb_build_object(''title'',''Changed'',''phone'',''+14155552671'',''kind'',''service'',''startsAt'',now()+interval ''5 days 10 hours'',''endsAt'',now()+interval ''5 days 11 hours''))',
 :'request'
),'booking request ID cannot be reused for changed details','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(format(
 'SELECT book_appointment(gen_random_uuid(),jsonb_build_object(''title'',''Full bay'',''phone'',''+14155552671'',''kind'',''service'',''startsAt'',now()+interval ''5 days 10 hours'',''endsAt'',now()+interval ''5 days 11 hours''))'
),'server capacity still rejects a new overlapping appointment','SLOT_FULL');
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.appointment_booking_receipts',
 'appointment retry receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
ROLLBACK;

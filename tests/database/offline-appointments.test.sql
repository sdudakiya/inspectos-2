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
SELECT gen_random_uuid() AS action_request \gset
SELECT jsonb_build_object(
 'id',:'appointment','title','Offline service','phone','+14155552671','kind','service',
 'startsAt',now()+interval '6 days 10 hours','endsAt',now()+interval '6 days 10 hours 30 minutes',
 'promisedPickupAt',now()+interval '6 days 11 hours','bayId',null
) AS reschedule_data \gset
SELECT appointment_action_idempotent(:'action_request',:'appointment','appointment',:'reschedule_data'::jsonb) AS action_result \gset
SELECT pg_temp.assert_true(
 appointment_action_idempotent(:'action_request',:'appointment','appointment',:'reschedule_data'::jsonb)=:'action_result'::jsonb
 AND (SELECT starts_at::date=(now()+interval '6 days')::date AND ends_at-starts_at=interval '30 minutes'
      FROM appointments WHERE id=:'appointment'),
 'reschedule retries return the receipt without changing the appointment twice'
);
SELECT pg_temp.reject(format(
 'SELECT appointment_action_idempotent(%L,%L,''appointment'',jsonb_set(%L::jsonb,''{startsAt}'',to_jsonb(now()+interval ''7 days'')))',
 :'action_request',:'appointment',:'reschedule_data'
),'appointment action request ID cannot be reused for changed details','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(format(
 'SELECT appointment_action_idempotent(%L,%L,NULL,%L::jsonb)',
 :'action_request',:'appointment',:'reschedule_data'
),'appointment action requires a non-null action','VALIDATION_FAILED');
SELECT gen_random_uuid() AS state_request \gset
SELECT jsonb_build_object('id',:'appointment','state','cancelled') AS state_data \gset
SELECT appointment_action_idempotent(:'state_request',:'appointment','appointment_state',:'state_data'::jsonb) AS state_result \gset
SELECT pg_temp.assert_true(
 appointment_action_idempotent(:'state_request',:'appointment','appointment_state',:'state_data'::jsonb)=:'state_result'::jsonb
 AND (SELECT state='cancelled' FROM appointments WHERE id=:'appointment'),
 'appointment state retries return the receipt after the state changes'
);
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.appointment_booking_receipts',
 'appointment retry receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.appointment_action_receipts',
 'appointment action receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
ROLLBACK;

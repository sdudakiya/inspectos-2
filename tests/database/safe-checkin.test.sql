\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $$;
CREATE FUNCTION pg_temp.reject(query text,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN BEGIN EXECUTE query; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS: % (%: %)',label,SQLSTATE,SQLERRM; RETURN; END; RAISE EXCEPTION 'FAIL: % (call succeeded)',label; END $$;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
('10000000-0000-4000-8000-000000000001','checkin@example.invalid','{"shop_name":"Check-in test"}');
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT quick_add_order('{"customer":{"firstName":"Pat","lastName":"Lee","phoneMobile":"+14155552671"},"vehicle":{"year":2020,"make":"Toyota","model":"Camry","licensePlate":"OLD-1","odometerIn":100}}') AS id \gset first_
SELECT customer_id,vehicle_id FROM repair_orders WHERE id=:'first_id' \gset first_
SELECT quick_add_order(jsonb_build_object('customer',jsonb_build_object('id',:'first_customer_id'),
 'vehicle','{"year":2022,"make":"Honda","model":"Civic","licensePlate":"NEW-2","odometerIn":200}'::jsonb)) AS id \gset second_
SELECT customer_id,vehicle_id FROM repair_orders WHERE id=:'second_id' \gset second_
SELECT pg_temp.assert_true(:'first_vehicle_id'<>:'second_vehicle_id'
 AND (SELECT odometer_in=100 FROM vehicles WHERE id=:'first_vehicle_id'),
 'adding another car preserves the old car and odometer');
SELECT quick_add_order('{"customer":{"firstName":"Pat","lastName":"Lee","phoneMobile":"+14155552672"},"vehicle":{"year":2020,"make":"Toyota","model":"Camry"}}') AS id \gset other_
SELECT customer_id,vehicle_id FROM repair_orders WHERE id=:'other_id' \gset other_
SELECT pg_temp.assert_true(:'other_customer_id'<>:'first_customer_id','shared name does not override a different phone');
SELECT pg_temp.reject(format('SELECT quick_add_order(jsonb_build_object(''customer'',jsonb_build_object(''id'',%L),''vehicle'',jsonb_build_object(''id'',%L)))',:'other_customer_id',:'first_vehicle_id'),'cannot reassign a vehicle during check-in');
SELECT operations_action('appointment',NULL,jsonb_build_object('title','Journey','phone','+14155552671','kind','service','startsAt',now()+interval '1 day','endsAt',now()+interval '1 day 30 minutes','promisedPickupAt',now()+interval '3 days'));
SELECT id FROM appointments WHERE title='Journey' \gset appt_
SELECT operations_action('appointment_state',NULL,jsonb_build_object('id',:'appt_id','state','arrived'));
SELECT jsonb_build_object('appointmentId',:'appt_id','customer',jsonb_build_object('id',:'first_customer_id'),'vehicle',jsonb_build_object('id',:'first_vehicle_id')) AS input \gset appt_
SELECT quick_add_order(:'appt_input') AS id \gset linked_
SELECT pg_temp.assert_true((SELECT repair_order_id=:'linked_id' AND state='completed' FROM appointments WHERE id=:'appt_id'), 'arrived booking is completed and linked');
SELECT pg_temp.assert_true((SELECT vehicle_id=:'first_vehicle_id' AND eta_due_at=(SELECT promised_pickup_at FROM appointments WHERE id=:'appt_id') FROM repair_orders WHERE id=:'linked_id'), 'retains selected older vehicle and promised pickup');
SELECT pg_temp.reject(format('SELECT quick_add_order(%L)',:'appt_input'),'second check-in of the same appointment is refused');
SELECT pg_temp.assert_true((SELECT ends_at - starts_at=interval '30 minutes' AND promised_pickup_at>ends_at FROM appointments WHERE id=:'appt_id'),'pickup promise does not extend the capacity reservation');
SELECT row_version FROM repair_orders WHERE id=:'other_id' \gset other_
SELECT correct_order_identity(:'other_id',:'first_customer_id',:'second_vehicle_id','Correct intake selection',:'other_row_version');
SELECT pg_temp.assert_true((SELECT customer_id=:'first_customer_id' AND vehicle_id=:'second_vehicle_id' FROM repair_orders WHERE id=:'other_id') AND EXISTS(SELECT 1 FROM audit_events WHERE repair_order_id=:'other_id' AND event_type='RO_IDENTITY_CORRECTED'),'correction changes and audits the pair');
SELECT create_service_link(:'other_id');
SELECT row_version FROM repair_orders WHERE id=:'other_id' \gset other_
SELECT pg_temp.reject(format('SELECT correct_order_identity(%L,%L,%L,%L,%L)',:'other_id',:'other_customer_id',:'other_vehicle_id','Preserve shared record',:'other_row_version'),'shared order cannot be reassigned');
ROLLBACK;

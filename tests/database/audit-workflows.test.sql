-- Regression tests for the e1d237e workflow audit.
-- Run only with the disposable scripts/test-database.sh fixture.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $$;
CREATE FUNCTION pg_temp.reject(query text,label text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN BEGIN EXECUTE query; EXCEPTION WHEN OTHERS THEN IF SQLERRM IS DISTINCT FROM expected THEN RAISE; END IF; RAISE NOTICE 'PASS: % (%: %)',label,SQLSTATE,SQLERRM; RETURN; END; RAISE EXCEPTION 'FAIL: % (call succeeded)',label; END $$;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
('10000000-0000-4000-8000-000000000001','ops-a@example.invalid','{"shop_name":"Ops A"}'),
('20000000-0000-4000-8000-000000000002','ops-b@example.invalid','{"shop_name":"Ops B"}'),
('30000000-0000-4000-8000-000000000003','customer@example.invalid','{"account_kind":"customer"}');
SELECT pg_temp.assert_true(NOT EXISTS(SELECT 1 FROM profiles WHERE id='30000000-0000-4000-8000-000000000003'),'customer signup creates no staff/shop membership');
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
UPDATE shops SET country_code='US',currency_code='USD',locale='en-US',distance_unit='mi' WHERE id=:'shop';
SELECT quick_add_order('{"customer":{"firstName":"Ops","lastName":"Customer","phoneMobile":"+14155552671","email":"customer@example.invalid"},"vehicle":{"year":2021,"make":"Toyota","model":"Camry"}}') AS ro \gset
RESET ROLE;
UPDATE repair_orders SET status_updated_at=now()-interval '1 hour' WHERE id=:'ro';
SET ROLE authenticated;
SELECT id AS inspection FROM status_pipelines WHERE status_code='DVI_INSPECTION' \gset
SELECT id AS ready FROM status_pipelines WHERE status_code='COMPLETED_READY' \gset
SELECT id AS intake FROM status_pipelines WHERE status_code='CHECKED_IN' \gset
SELECT id AS appt FROM status_pipelines WHERE status_code='APPT' \gset
SELECT id AS bay FROM bays LIMIT 1 \gset
SAVEPOINT stage; SELECT transition_order(:'ro',:'inspection'); ROLLBACK TO stage;
SAVEPOINT hidden_qc;
SELECT pg_temp.reject(format('SELECT transition_order(%L,%L,p_qc_signoff=>true)',:'ro',:'appt'),'01 hidden QC rejected','VALIDATION_FAILED');

ROLLBACK TO hidden_qc;
SAVEPOINT archived_start;
SELECT archive_order(:'ro');
SELECT row_version AS archived_version FROM repair_orders WHERE id=:'ro' \gset
SELECT pg_temp.reject(format('SELECT dvi_start(%L,NULL)',:'ro'),'archived order cannot start an inspection','ORDER_ARCHIVED');
SELECT pg_temp.assert_true(NOT EXISTS(SELECT FROM dvi_inspections WHERE repair_order_id=:'ro')
 AND EXISTS(SELECT FROM repair_orders WHERE id=:'ro' AND row_version=:'archived_version' AND current_status_id=:'intake'),
 'blocked start leaves order and inspections untouched');
ROLLBACK TO archived_start;
SELECT dvi_start(:'ro',NULL) AS dvi \gset
SELECT pg_temp.assert_true((SELECT current_status_id=:'inspection' AND dvi_status='in_progress' FROM repair_orders WHERE id=:'ro'),'dvi_start advances checked-in order to DVI_INSPECTION');
SELECT pg_temp.assert_true(EXISTS(SELECT 1 FROM audit_events WHERE repair_order_id=:'ro' AND event_type='STATUS_TRANSITION' AND payload->>'toStatusId'=:'inspection'::text),'dvi_start records status transition audit');
SAVEPOINT late_dvi;
SELECT quick_add_order('{"customer":{"firstName":"Late","lastName":"Order","phoneMobile":"+14155552679"},"vehicle":{"year":2023,"make":"Ford","model":"Escape"}}') AS late_ro \gset
RESET ROLE;
UPDATE repair_orders SET current_status_id=(SELECT id FROM status_pipelines WHERE shop_id=:'shop' AND status_code='QUALITY_CONTROL'),
 status_updated_at=now()-interval '1 hour' WHERE id=:'late_ro';
SET ROLE authenticated;
SELECT transition_order(:'late_ro',:'ready',p_qc_signoff=>true);
SELECT dvi_start(:'late_ro',NULL) AS late_dvi \gset
SELECT pg_temp.assert_true((SELECT current_status_id=:'ready' FROM repair_orders WHERE id=:'late_ro'),'dvi_start does not move terminal order backwards');
ROLLBACK TO late_dvi;
SELECT save_dvi_item(:'dvi','Brakes','Front pads','red','Replace',100) AS item \gset
SAVEPOINT archived_draft;
INSERT INTO storage.objects(bucket_id,name) VALUES('dvi-media', :'shop' || '/dvi/archive.jpg');
INSERT INTO dvi_media(shop_id,dvi_item_id,storage_key,content_type,byte_size)
VALUES(:'shop',:'item',:'shop'||'/dvi/archive.jpg','image/jpeg',12);
SELECT archive_order(:'ro');
SELECT pg_temp.reject(format('SELECT dvi_start(%L,NULL)',:'ro'),'archived draft cannot be restarted','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('SELECT save_dvi_item(%L,''Extra'',''New'',''yellow'','''',0)',:'dvi'),'archived draft cannot add findings','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('SELECT save_dvi_item(%L,''Brakes'',''Front pads'',''green'','''',0,%L,updated_at) FROM dvi_items WHERE id=%L',:'dvi',:'item',:'item'),'archived draft refuses queued edits','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('SELECT dvi_submit(%L)',:'dvi'),'archived legacy submit','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('SELECT operations_action(''submit_inspection'',%L)',:'ro'),'archived advisor submission','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('INSERT INTO dvi_media(shop_id,dvi_item_id,storage_key,content_type,byte_size) VALUES(%L,%L,%L,''image/jpeg'',12)',:'shop',:'item',:'shop'||'/photo.jpg'),'archived draft refuses photos','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('DELETE FROM dvi_media WHERE dvi_item_id=%L',:'item'),'archived photo attachment retained','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('DELETE FROM storage.objects WHERE name=%L',:'shop'||'/dvi/archive.jpg'),'archived photo object retained','ORDER_ARCHIVED');
SELECT pg_temp.assert_true((SELECT count(*)=1 AND bool_and(condition='red') FROM dvi_items WHERE dvi_id=:'dvi'),'archived findings retained');
ROLLBACK TO archived_draft;
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT dvi_send(:'dvi')->>'token' AS token \gset
SELECT record_inspection_share(:'dvi');
SAVEPOINT closed;
SELECT assign_bay(:'ro',:'bay');
RESET ROLE;
UPDATE repair_orders SET current_status_id=(SELECT id FROM status_pipelines WHERE shop_id=:'shop' AND status_code='QUALITY_CONTROL'),
 status_updated_at=now()-interval '1 hour' WHERE id=:'ro';
SET ROLE authenticated;
SELECT transition_order(:'ro',:'ready',p_qc_signoff=>true);
SET ROLE service_role;
SELECT portal_collection(:'token')->'slots'->>0 AS slot \gset
SAVEPOINT approval;
SELECT pg_temp.reject(format('SELECT authorize_estimate(%L,%L,jsonb_build_array(jsonb_build_object(''itemId'',%L,''approved'',true)),''typed:Ops Customer'','''','''',''I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.'')',:'token',:'dvi',:'item'),'02 closed order','ORDER_CLOSED');
SET ROLE authenticated;


ROLLBACK TO approval;
SET ROLE authenticated;
SELECT quick_add_order('{"customer":{"firstName":"Other","lastName":"Person","phoneMobile":"+14155552672"},"vehicle":{"year":2022,"make":"Honda","model":"Civic"}}') AS second_order \gset
SELECT assign_bay(:'second_order',:'bay');
RESET ROLE;
UPDATE repair_orders SET status_updated_at=now()-interval '1 hour' WHERE id=:'ro';
SET ROLE authenticated;
SELECT transition_order(:'ro',:'intake');
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM repair_orders WHERE bay_id=:'bay' AND current_status_id=:'intake'),'04 one bay occupant');
SET ROLE service_role;
SELECT pg_temp.reject(format('SELECT portal_collection(%L,%L)',:'token',:'slot'),'09 reopened pickup','ORDER_NOT_READY');
ROLLBACK TO closed;

SAVEPOINT billing;
UPDATE shops SET currency_code='INR' WHERE id=:'shop';
SELECT pg_temp.reject(format('SELECT operations_action(''invoice'',%L,''{"expectedCurrency":"INR","number":"BAD","lines":[{"description":"Pads","quantity":1,"unitCents":5000}],"note":"Correct"}'')',:'ro'),'05 currency mismatch','STALE_VERSION');
SELECT operations_action('invoice',:'ro','{"expectedCurrency":"USD","number":"OPS-001","lines":[{"description":"Brake pads","quantity":2,"unitCents":5000}],"taxCents":1000,"note":"Agreed repair scope"}');
SELECT id AS invoice FROM invoices WHERE repair_order_id=:'ro' \gset
SELECT pg_temp.assert_true((SELECT currency='USD' FROM invoices WHERE id=:'invoice'),'AUDIT shop INR but issued USD');
ROLLBACK TO billing;
SAVEPOINT archived;
SELECT archive_order(:'ro');
SELECT pg_temp.reject(format('SELECT dvi_send(%L)',:'dvi'),'archived publication blocked','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('SELECT dvi_revise(%L,''Changed scope'')',:'dvi'),'archived revision blocked','ORDER_ARCHIVED');
SELECT pg_temp.reject(format('SELECT record_inspection_share(%L)',:'dvi'),'archived share blocked','ORDER_ARCHIVED');
SET ROLE service_role;
SELECT pg_temp.assert_true((portal_get(:'token')->>'isArchived')::boolean,'archived service history still readable');
SET ROLE authenticated;
SELECT operations_action('invoice',:'ro','{"number":"OPS-001","lines":[{"description":"Brake pads","quantity":2,"unitCents":5000}],"taxCents":1000,"note":"Agreed repair scope"}');
SELECT id AS invoice FROM invoices WHERE repair_order_id=:'ro' \gset
SELECT operations_action('invoice_void',:'ro',jsonb_build_object('invoiceId',:'invoice')); SELECT pg_temp.assert_true((SELECT state='void' FROM invoices WHERE id=:'invoice'),'25 archived void');
ROLLBACK TO archived;

SET ROLE service_role;
SELECT authorize_estimate(:'token',:'dvi',jsonb_build_array(jsonb_build_object('itemId',:'item','approved',true)),'typed:Ops Customer','','','I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.');
SET ROLE authenticated;
SELECT acknowledge_approval(:'dvi');
SELECT id AS task FROM work_tasks WHERE repair_order_id=:'ro' \gset
SAVEPOINT labor;
INSERT INTO staff_invites(shop_id,email,role,first_name,last_name) VALUES(:'shop','ops-tech@example.invalid','technician','Test','Technician');
RESET ROLE;
INSERT INTO auth.users(id,email) VALUES('40000000-0000-4000-8000-000000000004','ops-tech@example.invalid');
SET ROLE authenticated;
SELECT assign_technician(:'ro','40000000-0000-4000-8000-000000000004');
SET request.jwt.claim.sub='40000000-0000-4000-8000-000000000004';
SELECT operations_action('task',:'ro',jsonb_build_object('id',:'task','state','working'));
SELECT operations_action('clock_start',:'ro');
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SELECT assign_technician(:'ro',NULL);
SET request.jwt.claim.sub='40000000-0000-4000-8000-000000000004';
SELECT operations_action('clock_stop',:'ro'); SELECT pg_temp.assert_true(EXISTS(SELECT 1 FROM labor_entries WHERE repair_order_id=:'ro' AND stopped_at IS NOT NULL),'24 stop after reassignment');
ROLLBACK TO labor;
SELECT dvi_revise(:'dvi','No repairs needed') AS v2 \gset
SAVEPOINT excessive;
SELECT save_dvi_item(:'v2','Additional findings','Finding '||n,'yellow','',0) FROM generate_series(1,199) n;
SELECT pg_temp.reject(format('SELECT save_dvi_item(%L,''Extra'',''Last'',''yellow'','''',0)',:'v2'),'10 limit','VALIDATION_FAILED');
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT dvi_send(:'v2')->>'token' AS big_link \gset
SELECT pg_temp.assert_true((SELECT count(*)=200 FROM dvi_items WHERE dvi_id=:'v2' AND condition<>'green'),'AUDIT published 200 recommendations');
ROLLBACK TO excessive;
SELECT save_dvi_item(dvi_id,category,title,'green','All clear',0,id,updated_at) FROM dvi_items WHERE dvi_id=:'v2';
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT dvi_send(:'v2')->>'token' AS link2 \gset
SELECT pg_temp.assert_true((SELECT state='superseded' FROM work_tasks WHERE id=:'task'),'23 obsolete task retired');
SELECT record_inspection_share(:'v2');
RESET ROLE;
UPDATE repair_orders SET current_status_id=(SELECT id FROM status_pipelines WHERE shop_id=:'shop' AND status_code='QUALITY_CONTROL'),
 status_updated_at=now()-interval '1 hour' WHERE id=:'ro';
SET ROLE authenticated;
SELECT transition_order(:'ro',:'ready',p_qc_signoff=>true);
SELECT operations_action('appointment',NULL,jsonb_build_object('customerId',customer_id,'vehicleId',vehicle_id,'title','Booked','phone','123456','kind','service','startsAt',now()+interval '1 day','endsAt',now()+interval '1 day 30 minutes')) FROM repair_orders WHERE id=:'ro';
SELECT pg_temp.assert_true(EXISTS(SELECT 1 FROM appointments a JOIN repair_orders r ON r.customer_id=a.customer_id AND r.vehicle_id=a.vehicle_id WHERE r.id=:'ro'),'18 appointment linked');
ROLLBACK;

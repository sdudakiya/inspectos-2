-- Diagnostic assertions for e1d237e. PASS means the named defect was observed.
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
SELECT pg_temp.reject(format('SELECT transition_order(%L,%L)',:'ro',:'inspection'),'AUDIT default shop blocks inspection entry','DVI_REQUIRED');
SAVEPOINT hidden_qc;
SELECT transition_order(:'ro',:'appt',p_qc_signoff=>true);
SELECT pg_temp.assert_true((SELECT qc_status='passed' FROM repair_orders WHERE id=:'ro'),'AUDIT hidden QC passes on appointment move');
ROLLBACK TO hidden_qc;
SELECT dvi_start(:'ro',NULL) AS dvi \gset
SELECT save_dvi_item(:'dvi','Brakes','Front pads','red','Replace',100) AS item \gset
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT dvi_send(:'dvi')->>'token' AS token \gset
SAVEPOINT closed;
SELECT assign_bay(:'ro',:'bay');
SELECT transition_order(:'ro',:'ready',p_qc_signoff=>true);
SET ROLE service_role;
SELECT portal_collection(:'token')->'slots'->>0 AS slot \gset
SAVEPOINT approval;
SELECT authorize_estimate(:'token',:'dvi',jsonb_build_array(jsonb_build_object('itemId',:'item','approved',true)),'typed:Ops Customer','','','I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.');
SET ROLE authenticated;
SELECT pg_temp.assert_true((SELECT qc_status='pending' AND current_status_id=:'ready' FROM repair_orders WHERE id=:'ro')
  AND EXISTS(SELECT 1 FROM work_tasks WHERE repair_order_id=:'ro' AND state='pending'),'AUDIT closed order acquired new task and pending QC');
ROLLBACK TO approval;
SET ROLE authenticated;
SELECT quick_add_order('{"customer":{"firstName":"Other","lastName":"Person","phoneMobile":"+14155552672"},"vehicle":{"year":2022,"make":"Honda","model":"Civic"}}') AS second_order \gset
SELECT assign_bay(:'second_order',:'bay');
RESET ROLE;
UPDATE repair_orders SET status_updated_at=now()-interval '1 hour' WHERE id=:'ro';
SET ROLE authenticated;
SELECT transition_order(:'ro',:'intake');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM repair_orders WHERE bay_id=:'bay' AND current_status_id=:'intake'),'AUDIT two active orders share one bay');
SET ROLE service_role;
SELECT pg_temp.assert_true(portal_collection(:'token',:'slot')->>'booking' IS NULL,'AUDIT pickup write returns normally without booking');
ROLLBACK TO closed;

SAVEPOINT billing;
UPDATE shops SET currency_code='INR' WHERE id=:'shop';
SELECT operations_action('invoice',:'ro','{"number":"OPS-001","lines":[{"description":"Brake pads","quantity":2,"unitCents":5000}],"taxCents":1000,"note":"Agreed repair scope"}');
SELECT id AS invoice FROM invoices WHERE repair_order_id=:'ro' \gset
SELECT pg_temp.assert_true((SELECT currency='USD' FROM invoices WHERE id=:'invoice'),'AUDIT shop INR but issued USD');
ROLLBACK TO billing;
SAVEPOINT archived;
SELECT archive_order(:'ro');
SELECT operations_action('invoice',:'ro','{"number":"OPS-001","lines":[{"description":"Brake pads","quantity":2,"unitCents":5000}],"taxCents":1000,"note":"Agreed repair scope"}');
SELECT id AS invoice FROM invoices WHERE repair_order_id=:'ro' \gset
SELECT pg_temp.reject(format('SELECT operations_action(''invoice_void'',%L,jsonb_build_object(''invoiceId'',%L))',:'ro',:'invoice'),'AUDIT archived invoice cannot be voided','ORDER_ARCHIVED');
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
SELECT operations_action('clock_start',:'ro');
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SELECT assign_technician(:'ro',NULL);
SET request.jwt.claim.sub='40000000-0000-4000-8000-000000000004';
SELECT pg_temp.reject(format('SELECT operations_action(''clock_stop'',%L)',:'ro'),'AUDIT reassigned technician cannot stop clock','FORBIDDEN');
ROLLBACK TO labor;
SELECT dvi_revise(:'dvi','No repairs needed') AS v2 \gset
SAVEPOINT excessive;
SELECT save_dvi_item(:'v2','Additional findings','Finding '||n,'yellow','',0) FROM generate_series(1,200) n;
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT dvi_send(:'v2')->>'token' AS big_link \gset
SELECT pg_temp.assert_true((SELECT count(*)=201 FROM dvi_items WHERE dvi_id=:'v2' AND condition<>'green'),'AUDIT published 201 recommendations');
ROLLBACK TO excessive;
SELECT save_dvi_item(dvi_id,category,title,'green','All clear',0,id,updated_at) FROM dvi_items WHERE dvi_id=:'v2';
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT dvi_send(:'v2')->>'token' AS link2 \gset
SELECT pg_temp.reject(format('SELECT operations_action(''task'',%L,jsonb_build_object(''id'',%L,''state'',''done''))',:'ro',:'task'),'AUDIT all-green revision strands v1 task','WORK_NOT_AUTHORIZED');
SELECT pg_temp.reject(format('SELECT transition_order(%L,%L,p_qc_signoff=>true)',:'ro',:'ready'),'AUDIT stranded v1 task blocks QC','WORK_INCOMPLETE');
ROLLBACK;

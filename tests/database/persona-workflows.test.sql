\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $$;
CREATE FUNCTION pg_temp.reject(query text,label text,expected text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN BEGIN EXECUTE query; EXCEPTION WHEN OTHERS THEN IF expected IS NOT NULL AND SQLERRM<>expected THEN RAISE; END IF; RAISE NOTICE 'PASS: % (%: %)',label,SQLSTATE,SQLERRM; RETURN; END; RAISE EXCEPTION 'FAIL: % (call succeeded)',label; END $$;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
('10000000-0000-4000-8000-000000000001','ops-a@example.invalid','{"shop_name":"Ops A"}'),
('20000000-0000-4000-8000-000000000002','ops-b@example.invalid','{"shop_name":"Ops B"}'),
('30000000-0000-4000-8000-000000000003','customer@example.invalid','{"account_kind":"customer"}');
SELECT pg_temp.assert_true(NOT EXISTS(SELECT 1 FROM profiles WHERE id='30000000-0000-4000-8000-000000000003'),'customer signup creates no staff/shop membership');
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
UPDATE shops SET country_code='US',currency_code='USD',locale='en-US',distance_unit='mi' WHERE id=:'shop';
-- Use the same booking and check-in RPCs as Schedule and Quick Add.
SELECT book_appointment(gen_random_uuid(),jsonb_build_object(
 'title','Ops Customer','phone','+14155552671','kind','service',
 'startsAt',now()+interval '1 day','endsAt',now()+interval '1 day 30 minutes',
 'promisedPickupAt',now()+interval '2 days'
)) AS booking \gset
-- PostgREST ends the booking transaction before dispatching another request.
SELECT set_config('claritauto.appointment_request_id','',true);
SELECT operations_action('appointment_state',NULL,jsonb_build_object('id',:'booking','state','arrived'));
SELECT checkin_order_idempotent(gen_random_uuid(),jsonb_build_object(
 'appointmentId',:'booking',
 'customer','{"firstName":"Ops","lastName":"Customer","phoneMobile":"+14155552671","email":"customer@example.invalid"}'::jsonb,
 'vehicle','{"year":2021,"make":"Toyota","model":"Camry"}'::jsonb
)) AS ro \gset
SELECT pg_temp.assert_true((
 SELECT a.state='completed' AND r.eta_due_at=a.promised_pickup_at AND s.status_code='CHECKED_IN'
 FROM appointments a JOIN repair_orders r ON r.id=a.repair_order_id
 JOIN status_pipelines s ON s.id=r.current_status_id
 WHERE a.id=:'booking' AND r.id=:'ro'
),'check-in links and completes the booking and preserves the pickup promise');
-- Disable only the timed delay so the test can traverse real workflow guards immediately.
UPDATE status_pipelines SET cooldown_seconds=0 WHERE shop_id=:'shop';
SELECT operations_action('customer_email',:'ro','{"email":"updated@example.invalid","expectedEmail":"customer@example.invalid"}');
SELECT pg_temp.assert_true((SELECT c.email='updated@example.invalid' FROM customers c JOIN repair_orders r ON r.customer_id=c.id WHERE r.id=:'ro'),'staff can correct existing customer email');
SELECT pg_temp.reject(format('SELECT operations_action(''customer_email'',%L,''{"email":"stale@example.invalid","expectedEmail":"customer@example.invalid"}'')',:'ro'),'customer contact updates reject a stale editing base');
SELECT operations_action('customer_email',:'ro','{"email":"customer@example.invalid","expectedEmail":"updated@example.invalid"}');
INSERT INTO staff_invites(shop_id,email,role) VALUES
 (:'shop','advisor@example.invalid','advisor'),(:'shop','mechanic@example.invalid','technician'),(:'shop','qa@example.invalid','quality_analyst');
RESET ROLE;
INSERT INTO auth.users(id,email) VALUES
 ('60000000-0000-4000-8000-000000000006','advisor@example.invalid'),
 ('70000000-0000-4000-8000-000000000007','mechanic@example.invalid'),
 ('80000000-0000-4000-8000-000000000008','qa@example.invalid');
RESET ROLE;
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT dvi_start(%L,NULL)',:'ro'),'technician cannot start advisor inspection');
RESET ROLE;
SET request.jwt.claim.sub='60000000-0000-4000-8000-000000000006';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT assign_technician(%L,%L)',:'ro',auth.uid()),'advisor cannot be assigned technician work');
SELECT pg_temp.reject(format('SELECT assign_advisor(%L,%L)',:'ro','70000000-0000-4000-8000-000000000007'),'technician cannot be assigned advisor inspections');
SELECT assign_advisor(:'ro',auth.uid());
SELECT assign_technician(:'ro','70000000-0000-4000-8000-000000000007');
SELECT pg_temp.assert_true(work_queue_page('handoffs')->'items'->0->>'id'=:'ro','advisor sees check-in needing inspection');
SELECT dvi_start(:'ro',NULL) AS dvi \gset
SELECT gen_random_uuid() AS request \gset
SELECT create_dvi_finding(:'dvi','Brakes','Front pads','red','Replace',100,:'request') AS item \gset
SELECT pg_temp.assert_true(create_dvi_finding(:'dvi','Brakes','Front pads','red','Replace',100,:'request')=:'item'
 AND (SELECT count(*)=1 FROM dvi_items WHERE dvi_id=:'dvi' AND title='Front pads'),'advisor retries after lost response without duplicate');
SELECT pg_temp.reject(format('SELECT create_dvi_finding(%L,''Brakes'',''Front pads'',''red'',''Changed'',100,%L)',:'dvi',:'request'),'retry cannot overwrite new content');
RESET ROLE;
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT create_dvi_finding(%L,''Brakes'',''Rear pads'',''red'',''Replace'',100,%L)',:'dvi',:'request'),'technician cannot submit advisor findings');
RESET ROLE;
SET request.jwt.claim.sub='60000000-0000-4000-8000-000000000006';
SET ROLE authenticated;

SELECT pg_temp.reject(format('SELECT dvi_send(%L)',:'dvi'),'publishing requires inspection submit and review');
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT save_dvi_item(dvi_id,category,title,condition,technician_notes,100,id,updated_at) FROM dvi_items WHERE id=:'item';
SELECT pg_temp.assert_true((SELECT reviewed_at IS NULL AND submitted_at IS NULL FROM dvi_inspections WHERE id=:'dvi'),'editing a finding resets review and submission');
SELECT operations_action('submit_inspection',:'ro');
SELECT operations_action('review_inspection',:'ro');
SELECT dvi_send(:'dvi')->>'token' AS token \gset
SELECT pg_temp.assert_true(create_dvi_finding(:'dvi','Brakes','Front pads','red','Replace',100,:'request')=:'item','lost advisor reply reconciles after publication without editing the estimate');
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM followups WHERE repair_order_id=:'ro' AND kind='approval'),'publishing creates approval follow-up');
SELECT pg_temp.reject(format('SELECT operations_action(''clock_start'',%L)',:'ro'),'labor refused without customer approval');
RESET ROLE;
SET ROLE service_role;
SELECT authorize_estimate(:'token',:'dvi',jsonb_build_array(jsonb_build_object('itemId',:'item','approved',true)),'typed:Ops Customer','','','I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.');
SELECT portal_conversation(:'token','Can I collect after 5?');
SELECT pg_temp.reject('SELECT portal_conversation(''invalid'',''hello'')','invalid token cannot post conversation');
SELECT request_replacement_link(:'token','+14155552671');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM work_tasks WHERE repair_order_id=:'ro'),'approved recommendations create work tasks');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM followups WHERE repair_order_id=:'ro' AND kind='approval' AND completed_at IS NULL),'customer decisions close approval follow-up');
SELECT id AS task FROM work_tasks WHERE repair_order_id=:'ro' \gset
RESET ROLE;
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT operations_action(''task'',%L,jsonb_build_object(''id'',%L,''state'',''working''))',:'ro',:'task'),'assigned technician cannot start before advisor acknowledgment','WORK_NOT_AUTHORIZED');
SELECT pg_temp.reject(format('SELECT operations_action(''clock_start'',%L)',:'ro'),'assigned technician cannot clock in before advisor acknowledgment','WORK_NOT_AUTHORIZED');
RESET ROLE;
SET request.jwt.claim.sub='60000000-0000-4000-8000-000000000006';
SET ROLE authenticated;
SELECT acknowledge_approval(:'dvi');
SELECT id AS waiting_parts FROM status_pipelines WHERE status_code='WAITING_PARTS' \gset
SELECT id AS labor FROM status_pipelines WHERE status_code='IN_LABOR' \gset
SELECT id AS vendor FROM parts_vendors WHERE shop_id=:'shop' ORDER BY id LIMIT 1 \gset
SELECT transition_order(:'ro',:'waiting_parts',p_parts_vendor=>:'vendor');
SELECT id AS service_bay FROM bays WHERE shop_id=:'shop' ORDER BY id LIMIT 1 \gset
SELECT transition_order(:'ro',:'labor',p_bay=>:'service_bay');
SELECT pg_temp.assert_true((SELECT bay_id=:'service_bay' FROM repair_orders WHERE id=:'ro'),'labor uses the selected service bay');
SELECT pg_temp.reject(format('SELECT operations_action(''clock_start'',%L)',:'ro'),'advisor cannot start labor');
SELECT pg_temp.reject(format('SELECT operations_action(''task'',%L,jsonb_build_object(''id'',%L,''state'',''working''))',:'ro',:'task'),'advisor cannot perform approved work');
RESET ROLE;
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET ROLE authenticated;
SELECT pg_temp.assert_true(work_queue_page('mine')->'items'->0->>'id'=:'ro' AND repair_context(:'ro')->'approved' ? :'item','assigned technician sees approved repairs');
SELECT pg_temp.reject(format('SELECT operations_action(''clock_start'',%L)',:'ro'),'labor cannot start until approved repair is active','NO_ACTIVE_REPAIR');
SELECT operations_action('task',:'ro',jsonb_build_object('id',:'task','state','working'));
SELECT operations_action('clock_start',:'ro');
SELECT operations_action('task',:'ro',jsonb_build_object('id',:'task','state','blocked','note','Waiting for repair tooling'));
SELECT pg_temp.assert_true((SELECT count(*)=1 AND bool_and(stopped_at IS NOT NULL AND note LIKE 'Repair blocked:%') FROM labor_entries WHERE repair_order_id=:'ro'),'blocking last active repair stops the clock and records why');
SELECT pg_temp.assert_true((work_queue_page('mine')->'items'->0->>'blocked')::int=1,'technician queue shows one blocked approved repair');
SELECT pg_temp.reject(format('SELECT operations_action(''clock_start'',%L)',:'ro'),'blocked repair cannot restart labor','NO_ACTIVE_REPAIR');
SELECT operations_action('task',:'ro',jsonb_build_object('id',:'task','state','working'));
SELECT pg_temp.assert_true((work_queue_page('mine')->'items'->0->>'blocked')::int=0,'resuming clears the blocked count');
SELECT operations_action('clock_start',:'ro');
RESET ROLE;
SET request.jwt.claim.sub='80000000-0000-4000-8000-000000000008';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT operations_action(''qc'',%L,''{"roadTest":true,"repairCheck":true,"passed":true,"note":"Verified repairs"}''::jsonb)',:'ro'),'QC refused with unfinished tasks');
RESET ROLE;
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET ROLE authenticated;
SELECT operations_action('task',:'ro',jsonb_build_object('id',:'task','state','done'));
SELECT pg_temp.assert_true((SELECT count(*)=2 AND bool_and(stopped_at IS NOT NULL) AND count(*) FILTER(WHERE note LIKE 'Repair completed:%')=1 FROM labor_entries WHERE repair_order_id=:'ro'),'completing last active repair closes the resumed timer');
SELECT pg_temp.assert_true(EXISTS(SELECT FROM audit_events WHERE repair_order_id=:'ro' AND event_type='WORKFLOW_TASK' AND payload @> '{"state":"done","title":"Front pads","laborStopped":1}'),'task audit records automatic labor stop');
RESET ROLE;
SET request.jwt.claim.sub='80000000-0000-4000-8000-000000000008';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT operations_action(''qc'',%L,''{"roadTest":false,"repairCheck":true,"passed":true,"note":"Road test missing"}'')',:'ro'),'QC pass requires both checks','VALIDATION_FAILED');
SELECT operations_action('qc',:'ro','{"roadTest":false,"repairCheck":false,"passed":false,"note":"Repeat road test"}');
SELECT pg_temp.assert_true(work_queue_page('recheck')->'items'->0->>'id'=:'ro' AND repair_context(:'ro')->>'failure'='Repeat road test','QA sees failed jobs and rework notes');
RESET ROLE;
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT id AS terminal_id FROM status_pipelines WHERE shop_id=:'shop' AND is_terminal AND requires_qc_signoff LIMIT 1 \gset
SELECT id AS quality FROM status_pipelines WHERE status_code='QUALITY_CONTROL' \gset
SELECT transition_order(:'ro',:'quality');
SELECT pg_temp.reject(format('SELECT transition_order(%L,%L,p_qc_signoff=>true)',:'ro',:'terminal_id'),'failed QC cannot be signed off inline');
RESET ROLE;
SET request.jwt.claim.sub='80000000-0000-4000-8000-000000000008';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT operations_action(''qc'',%L,''{"roadTest":true,"repairCheck":true,"passed":true,"note":"Premature pass"}''::jsonb)',:'ro'),'failed QC requires rework');
RESET ROLE;
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET ROLE authenticated;
SELECT operations_action('task',:'ro',jsonb_build_object('id',:'task','state','pending'));
RESET ROLE;
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET ROLE authenticated;
SELECT operations_action('task',:'ro',jsonb_build_object('id',:'task','state','done'));
RESET ROLE;
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT transition_order(%L,%L,p_qc_signoff=>true)',:'ro',:'terminal_id'),'rework still requires fresh QC');
RESET ROLE;
SET request.jwt.claim.sub='80000000-0000-4000-8000-000000000008';
SET ROLE authenticated;
SELECT operations_action('qc',:'ro','{"roadTest":true,"repairCheck":true,"passed":true,"note":"Verified repairs"}');
SELECT pg_temp.assert_true((SELECT qc_status='passed' FROM repair_orders WHERE id=:'ro'),'QC pass recorded');
RESET ROLE;
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT operations_action('part_create',:'ro','{"title":"Pads","sku":"PAD-001","quantity":2}');
SELECT id AS part FROM part_requests WHERE repair_order_id=:'ro' \gset
SELECT id AS vendor FROM parts_vendors WHERE shop_id=:'shop' LIMIT 1 \gset
SELECT operations_action('part_update',:'ro',jsonb_build_object('id',:'part','state','ordered','vendorId',:'vendor','unitCostCents',1000));
SELECT operations_action('part_update',:'ro',jsonb_build_object('id',:'part','state','received'));
SELECT operations_action('part_update',:'ro',jsonb_build_object('id',:'part','state','returned'));
SELECT pg_temp.assert_true((SELECT state='returned' AND purchase_order IS NOT NULL FROM part_requests WHERE id=:'part'),'parts order/receive/return lifecycle and PO reference');
SELECT pg_temp.assert_true((SELECT sum(quantity)=0 FROM stock_movements WHERE sku='PAD-001'),'receipts and returns reconcile stock');
SELECT operations_action('stock_adjust',NULL,'{"sku":"PAD-001","title":"Pads","quantity":5,"note":"Opening stock count"}');
SELECT pg_temp.assert_true((stock_balances()->'items'->0->>'quantity')::numeric=5,'stock page totals include adjustments, receipts and returns');
SELECT operations_action('followup',:'ro','{"title":"Maintenance reminder","kind":"maintenance","dueAt":"2027-01-01T10:00:00Z"}');
SELECT id AS followup FROM followups WHERE repair_order_id=:'ro' AND kind='maintenance' \gset
SELECT operations_action('followup_done',:'ro',jsonb_build_object('id',:'followup'));
SELECT operations_action('reply',:'ro','{"body":"Yes, collection after 5 is available."}');
SELECT operations_action('invoice',:'ro','{"number":"OPS-001","lines":[{"description":"Brake pads","quantity":2,"unitCents":5000}],"taxCents":1000,"note":"Agreed repair scope"}');
SELECT id AS invoice FROM invoices WHERE repair_order_id=:'ro' \gset
SELECT record_failed_payment_attempt(:'ro',:'invoice','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',11000,'card','DECL-1','Issuer declined this attempt') AS failed_attempt \gset
SELECT pg_temp.assert_true(record_failed_payment_attempt(:'ro',:'invoice','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',11000,'card','DECL-1','Issuer declined this attempt')=:'failed_attempt'::uuid,'failed payment retries return the same attempt');
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM payment_attempts WHERE invoice_id=:'invoice'),'failed attempt is durably recorded once');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM payment_records WHERE invoice_id=:'invoice'),'failed attempt does not change collected payments');
SELECT pg_temp.reject(format('SELECT record_failed_payment_attempt(%L,%L,%L,10000,''card'',''DECL-1'',''Issuer declined this attempt'')',:'ro',:'invoice','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),'failed payment key reuse with different amount','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(format('SELECT record_failed_payment_attempt(%L,%L,gen_random_uuid(),11001,''card'','''',''Issuer declined this attempt'')',:'ro',:'invoice'),'failed payment above balance','VALIDATION_FAILED');
SELECT operations_action('payment',:'ro',jsonb_build_object('invoiceId',:'invoice','amountCents',11000,'method','cash','reference','Receipt-1','requestId','11111111-1111-4111-8111-111111111111'));
SELECT operations_action('payment',:'ro',jsonb_build_object('invoiceId',:'invoice','amountCents',11000,'method','cash','reference','Receipt-1','requestId','11111111-1111-4111-8111-111111111111'));
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM payment_records WHERE invoice_id=:'invoice'),'payment retries are idempotent');
SELECT pg_temp.reject(format('SELECT operations_action(''payment'',%L,jsonb_build_object(''invoiceId'',%L,''amountCents'',1,''method'',''cash'',''reference'',''extra'',''requestId'',gen_random_uuid()))',:'ro',:'invoice'),'overpayment refused');
SELECT pg_temp.reject(format('SELECT operations_action(''refund'',%L,jsonb_build_object(''invoiceId'',%L,''amountCents'',11001,''method'',''cash'',''reference'',''extra'',''requestId'',gen_random_uuid()))',:'ro',:'invoice'),'over-refund refused');
SELECT pg_temp.reject(format('SELECT operations_action(''invoice_void'',%L,jsonb_build_object(''invoiceId'',%L))',:'ro',:'invoice'),'paid invoice cannot be voided');
SELECT operations_action('refund',:'ro',jsonb_build_object('invoiceId',:'invoice','amountCents',11000,'method','cash','reference','Refund-1','requestId',gen_random_uuid()));
SELECT operations_action('invoice_void',:'ro',jsonb_build_object('invoiceId',:'invoice'));
SELECT operations_action('appointment',:'ro',jsonb_build_object('title','Collection','phone','+14155552671','kind','collection','startsAt',now()+interval '1 day','endsAt',now()+interval '1 day 1 hour','bayId',(SELECT id FROM bays WHERE shop_id=:'shop' LIMIT 1)));
SELECT id AS appointment FROM appointments WHERE repair_order_id=:'ro' AND kind='collection' \gset
SELECT pg_temp.reject(format('SELECT operations_action(''appointment'',%L,jsonb_build_object(''title'',''Conflict'',''phone'',''+14155552671'',''kind'',''service'',''startsAt'',now()+interval ''1 day'',''endsAt'',now()+interval ''1 day 1 hour'',''bayId'',(SELECT id FROM bays WHERE shop_id=%L LIMIT 1)))',:'ro',:'shop'),'overlapping bay appointment refused');
SELECT operations_action('appointment',:'ro',jsonb_build_object('id',:'appointment','title','Collection','phone','+14155552671','kind','collection','startsAt',now()+interval '2 days','endsAt',now()+interval '2 days 1 hour'));
SELECT operations_action('appointment_state',NULL,jsonb_build_object('id',:'appointment','state','arrived'));
SELECT pg_temp.reject(format('SELECT operations_action(''appointment_state'',NULL,jsonb_build_object(''id'',%L,''state'',''completed''))',:'appointment'),'collection before ready rejected');
SELECT operations_action('appointment_state',NULL,jsonb_build_object('id',:'appointment','state','cancelled'));
SELECT pg_temp.assert_true(jsonb_array_length(operations_report())=1,'owner report available');
INSERT INTO staff_invites(shop_id,email,role,first_name,last_name) VALUES(:'shop','ops-tech@example.invalid','technician','Test','Technician'),(:'shop','ops-parts@example.invalid','parts_specialist','Test','Parts');
RESET ROLE;
INSERT INTO auth.users(id,email) VALUES('40000000-0000-4000-8000-000000000004','ops-tech@example.invalid'),('50000000-0000-4000-8000-000000000005','ops-parts@example.invalid');
SET request.jwt.claim.sub='40000000-0000-4000-8000-000000000004';
SET ROLE authenticated;
SELECT pg_temp.reject(format('SELECT operations_action(''task'',%L,jsonb_build_object(''id'',%L,''state'',''pending''))',:'ro',:'task'),'unassigned technician cannot change repair tasks');
SELECT pg_temp.reject('SELECT operations_action(''vendor'',NULL,''{"name":"Forbidden"}'')','technician cannot administer suppliers');
SELECT pg_temp.assert_true(NOT has_permission('settings.shop'),'technician has no shop settings access');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM payment_attempts WHERE invoice_id=:'invoice'),'technician cannot read billing attempt history');
RESET ROLE;
SET request.jwt.claim.sub='50000000-0000-4000-8000-000000000005';
SET ROLE authenticated;
SELECT operations_action('vendor',NULL,'{"name":"Parts role supplier","phone":"+14155552672"}');
SELECT pg_temp.reject(format('SELECT operations_action(''invoice'',%L,''{}'')',:'ro'),'parts specialist cannot issue invoices');
RESET ROLE;
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT operations_action('staff_role',NULL,'{"userId":"40000000-0000-4000-8000-000000000004","role":"advisor"}');
SELECT pg_temp.assert_true((SELECT role='advisor' FROM user_roles WHERE user_id='40000000-0000-4000-8000-000000000004'),'owner can change a staff role');
SELECT pg_temp.assert_true(NOT ('settings.shop'=ANY(role_permissions('advisor'))),'advisor no longer configures shop settings');
INSERT INTO staff_invites(shop_id,email,role) VALUES(:'shop','cancel-me@example.invalid','advisor');
SELECT id AS invite FROM staff_invites WHERE email='cancel-me@example.invalid' \gset
SELECT operations_action('invite_cancel',NULL,jsonb_build_object('id',:'invite'));
SELECT pg_temp.assert_true(NOT EXISTS(SELECT 1 FROM staff_invites WHERE id=:'invite'),'pending invitation can be cancelled');

SELECT transition_order(:'ro',:'terminal_id');
SELECT pg_temp.assert_true((SELECT bay_id IS NULL AND current_status_id=:'terminal_id' FROM repair_orders WHERE id=:'ro'),'vehicle ready releases the service bay');
RESET ROLE;
SET ROLE service_role;
SELECT portal_collection(:'token')->'slots'->>0 AS collection_slot \gset
SELECT pg_temp.assert_true(:'collection_slot' IS NOT NULL,'completed service exposes available collection slots');
SELECT portal_collection(:'token',:'collection_slot');
SELECT pg_temp.assert_true((portal_collection(:'token')->>'booking')::timestamptz=:'collection_slot'::timestamptz,'customer can reserve a collection slot');
SELECT pg_temp.reject(format('SELECT portal_collection(%L,now()-interval ''1 day'')',:'token'),'customer cannot book a past/unlisted slot');
SELECT pg_temp.assert_true(jsonb_array_length(portal_billing(:'token'))=0,'void invoice hidden from customer billing');
RESET ROLE;
SET ROLE authenticated;

SELECT id AS handover FROM appointments WHERE repair_order_id=:'ro' AND kind='collection' AND state='booked' \gset
SELECT pg_temp.reject(format('SELECT operations_action(''appointment'',%L,jsonb_build_object(''title'',''Second pickup'',''phone'',''+14155552671'',''kind'',''collection'',''startsAt'',now()+interval ''3 days'',''endsAt'',now()+interval ''3 days 30 minutes''))',:'ro'),'second collection rejected');
SELECT operations_action('appointment_state',NULL,jsonb_build_object('id',:'handover','state','arrived'));
SELECT operations_action('invoice',:'ro','{"number":"OPS-002","lines":[{"description":"Brake pads","quantity":1,"unitCents":5000}],"note":"Replacement synthetic invoice"}');
SELECT id AS pickup_invoice FROM invoices WHERE repair_order_id=:'ro' AND state='issued' \gset
SELECT operations_action('payment',:'ro',jsonb_build_object('invoiceId',:'pickup_invoice','amountCents',5000,'method','cash','reference','Test-1','requestId',gen_random_uuid()));
SELECT operations_action('refund',:'ro',jsonb_build_object('invoiceId',:'pickup_invoice','amountCents',2500,'method','cash','reference','Test-refund','requestId',gen_random_uuid()));
SELECT pg_temp.reject(format('SELECT operations_action(''appointment_state'',NULL,jsonb_build_object(''id'',%L,''state'',''completed''))',:'handover'),'refund restores outstanding balance and blocks handover','OUTSTANDING_BALANCE');
SELECT pg_temp.assert_true((SELECT state='arrived' AND collected_at IS NULL FROM appointments WHERE id=:'handover'),'rejected handover preserves arrival');
SELECT operations_action('payment',:'ro',jsonb_build_object('invoiceId',:'pickup_invoice','amountCents',2500,'method','cash','reference','Test-2','requestId',gen_random_uuid()));
SELECT operations_action('appointment_state',NULL,jsonb_build_object('id',:'handover','state','completed'));
SELECT pg_temp.assert_true((SELECT is_collected FROM board_orders WHERE id=:'ro'),'staff order reflects collection');
SELECT pg_temp.assert_true((SELECT collected_by=auth.uid() AND collected_at IS NOT NULL FROM appointments WHERE id=:'handover'),'records handover staff and time');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(portal_collection(:'token')->>'collected'='true','portal shows completed handover');
SELECT pg_temp.assert_true(portal_get(:'token') @> '{"status":"Vehicle collected","isCollected":true}','portal service status reflects collection');
SELECT pg_temp.reject(format('SELECT portal_collection(%L,%L)',:'token',:'collection_slot'),'collected vehicle cannot rebook');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.reject(format('UPDATE repair_orders SET qc_status=''passed'' WHERE id=%L',:'ro'),'core orders remain read-only');
SELECT pg_temp.reject(format('INSERT INTO work_tasks(shop_id,repair_order_id,title) VALUES(%L,%L,''bypass'')',:'shop',:'ro'),'tasks cannot be forged by clients');
SELECT admin_change('local_branch','{"name":"Second branch"}')->>'shop' AS branch \gset
SELECT pg_temp.assert_true(current_shop_id()=:'shop','creation leaves home tab intact');
SELECT set_config('request.headers',jsonb_build_object('x-shop-id',:'branch')::text,true);
SELECT pg_temp.assert_true(current_shop_id()=:'branch','new tab switches scoped context');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM repair_orders WHERE id=:'ro'),'original shop data hidden after switching');
SELECT pg_temp.assert_true(jsonb_array_length(available_branches())=2,'explicit branch access retained');
SELECT pg_temp.reject('SELECT operations_report(true)','branch creation does not promote an owner to MSO admin');
SELECT set_config('request.headers','{}',true);
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM repair_orders WHERE id=:'ro'),'switch back restores original shop data');
SELECT pg_temp.assert_true((SELECT created_by=auth.uid() FROM repair_orders WHERE id=:'ro'),'home-shop repair order retains its creating user');
SELECT set_config('request.headers',jsonb_build_object('x-shop-id',:'branch')::text,true);
SELECT pg_temp.assert_true(current_shop_id()=:'branch' AND (SELECT shop_id=:'shop' FROM profiles WHERE id=auth.uid()),'branch selection changes request scope without moving the profile home shop');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true((SELECT created_by='10000000-0000-4000-8000-000000000001' FROM repair_orders WHERE id=:'ro'),'branch switch preserves the prior shop actor reference');
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.headers','{}',true);
SELECT pg_temp.assert_true(current_shop_id()=:'shop' AND (SELECT count(*)=1 FROM repair_orders WHERE id=:'ro'),'switching back restores home-shop request scope');
RESET ROLE;
SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM work_tasks WHERE repair_order_id=:'ro'),'cross-shop tasks isolated');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM invoices WHERE repair_order_id=:'ro'),'cross-shop invoices isolated');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM payment_attempts WHERE invoice_id=:'invoice'),'cross-shop payment attempts isolated');
SELECT pg_temp.reject(format('SELECT operations_action(''task'',%L,''{}'')',:'ro'),'cross-shop mutation refused');
SELECT pg_temp.reject(format('SELECT manage_branch(NULL,%L)',:'branch'),'unrelated owner cannot switch branches');
RESET ROLE;
SET request.jwt.claim.sub='30000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
SELECT pg_temp.reject('SELECT customer_services()','unverified email cannot read customer services');
RESET ROLE;
ALTER TABLE auth.users ADD COLUMN email_confirmed_at timestamptz;
UPDATE auth.users SET email_confirmed_at=now() WHERE id='30000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
SELECT pg_temp.assert_true(jsonb_array_length(customer_services())=1,'verified customer sees matching service history');
SELECT pg_temp.assert_true(customer_services(:'ro')->>'token' IS NOT NULL,'verified customer can obtain their own service link');
SELECT pg_temp.reject(format('SELECT operations_action(''task'',%L)',:'ro'),'customer account has no staff permissions');
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.reject('SELECT operations_action(''clock_start'')','anonymous operations refused');
SELECT pg_temp.reject(format('SELECT portal_conversation(%L)',:'token'),'anonymous client cannot bypass server conversation boundary');
RESET ROLE;
ROLLBACK;

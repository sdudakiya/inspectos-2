-- Run against disposable PostgreSQL + the Supabase test stubs only.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', label; END IF; RAISE NOTICE 'PASS: %', label; END $$;
CREATE FUNCTION pg_temp.reject(query text, expected_state text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE query;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected_state THEN RAISE NOTICE 'PASS: %', label; RETURN; END IF;
    RAISE EXCEPTION 'FAIL: % (unexpected %: %)', label, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL: % (call succeeded)', label;
END $$;
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
 ('10000000-0000-4000-8000-000000000001', 'test-a@example.invalid', '{"shop_name":"Test Shop A"}'),
 ('20000000-0000-4000-8000-000000000002', 'test-b@example.invalid', '{"shop_name":"Test Shop B"}');
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT current_shop_id() AS shop_id \gset a_
UPDATE shops SET country_code='US',currency_code='USD',locale='en-US',distance_unit='mi' WHERE id=:'a_shop_id';
SELECT quick_add_order('{"customer":{"firstName":"Test","lastName":"Customer","phoneMobile":"+14155552671"},"vehicle":{"year":2021,"make":"Toyota","model":"Camry"}}') AS order_id \gset a_
SELECT shop_id, customer_id, vehicle_id, current_status_id FROM repair_orders WHERE id=:'a_order_id' \gset a_ro_
SELECT dvi_start(:'a_order_id', NULL) AS dvi_id \gset a_
SELECT save_dvi_item(:'a_dvi_id','Brakes','Front brakes','red','',100) AS item_id \gset a_
SELECT save_dvi_item(:'a_dvi_id','Tires','Rear tire','yellow','',50) AS item_id \gset b_
SELECT save_dvi_item(:'a_dvi_id','Oil','Oil level','green','',NULL) AS item_id \gset c_
SELECT pg_temp.reject(format('SELECT save_dvi_item(%L,%L,%L,%L,%L,100,%L,%L)', :'a_dvi_id','Brakes','Front brakes','red','',:'a_item_id','2000-01-01'), 'P0001', 'stale finding edit rejected');
SELECT pg_temp.reject(format('UPDATE dvi_items SET customer_approved=true WHERE id=%L', :'a_item_id'), '42501', 'staff cannot forge customer decisions');
INSERT INTO storage.objects(bucket_id,name) VALUES('dvi-media', :'a_shop_id' || '/dvi/photo.jpg'),('dvi-media', :'a_shop_id' || '/dvi/original.jpg');
INSERT INTO dvi_media(shop_id,dvi_item_id,storage_key,original_storage_key,content_type,byte_size)
VALUES (:'a_shop_id',:'a_item_id',:'a_shop_id' || '/dvi/photo.jpg',:'a_shop_id' || '/dvi/original.jpg','image/jpeg',100);
SELECT operations_action('submit_inspection',:'a_order_id');
SELECT operations_action('review_inspection',:'a_order_id');
SELECT dvi_send(:'a_dvi_id')->>'token' AS token \gset a_
SELECT pg_temp.reject(format('UPDATE dvi_items SET estimated_cost=999 WHERE id=%L', :'a_item_id'), '42501', 'direct finding write cannot bypass publication lock');
SELECT pg_temp.reject(format('SELECT save_dvi_item(%L,%L,%L,%L,%L,999,%L,now())', :'a_dvi_id','Brakes','Front brakes','red','',:'a_item_id'), 'P0001', 'published finding RPC refuses changes');
SELECT pg_temp.reject(format('DELETE FROM dvi_media WHERE dvi_item_id=%L', :'a_item_id'), 'P0001', 'published photo metadata cannot be deleted');
SELECT pg_temp.reject(format('DELETE FROM storage.objects WHERE name=%L', :'a_shop_id' || '/dvi/photo.jpg'), 'P0001', 'published annotated object cannot be deleted');
SELECT pg_temp.reject(format('DELETE FROM storage.objects WHERE name=%L', :'a_shop_id' || '/dvi/original.jpg'), 'P0001', 'published original cannot be deleted');
RESET ROLE;
SET request.jwt.claim.sub = '20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT current_shop_id() AS shop_id \gset b_
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM repair_orders WHERE id=:'a_order_id'), 'cross-shop order isolation');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM dvi_media WHERE dvi_item_id=:'a_item_id'), 'cross-shop photo isolation');
RESET ROLE;
SET ROLE service_role;
INSERT INTO customers(shop_id,first_name,last_name,phone_mobile)
VALUES(:'b_shop_id','Constraint','Fixture','+15550000021') RETURNING id AS customer_id \gset b_
INSERT INTO vehicles(shop_id,customer_id,year,make,model)
VALUES(:'b_shop_id',:'b_customer_id',2020,'Constraint','Fixture') RETURNING id AS vehicle_id \gset b_
SELECT id AS status_id FROM status_pipelines WHERE shop_id=:'b_shop_id' ORDER BY step_order LIMIT 1 \gset b_
SELECT pg_temp.reject(format('INSERT INTO vehicles(shop_id,customer_id,year,make,model) VALUES (%L,%L,2020,''Constraint'',''Foreign Customer'')', :'b_shop_id', :'a_ro_customer_id'), '23503', 'vehicle cannot reference a customer from another shop');
SELECT pg_temp.reject(format('INSERT INTO repair_orders(shop_id,customer_id,vehicle_id,ro_number,current_status_id) VALUES (%L,%L,%L,''CROSS-SHOP-CUSTOMER'',%L)', :'b_shop_id', :'a_ro_customer_id', :'b_vehicle_id', :'b_status_id'), '23503', 'repair order cannot reference a customer from another shop');
SELECT pg_temp.reject(format('INSERT INTO repair_orders(shop_id,customer_id,vehicle_id,ro_number,current_status_id) VALUES (%L,%L,%L,''CROSS-SHOP-VEHICLE'',%L)', :'b_shop_id', :'b_customer_id', :'a_ro_vehicle_id', :'b_status_id'), '23503', 'repair order cannot reference a vehicle from another shop');
SELECT pg_temp.reject(format('INSERT INTO repair_orders(shop_id,customer_id,vehicle_id,ro_number,current_status_id) VALUES (%L,%L,%L,''CROSS-SHOP-STATUS'',%L)', :'b_shop_id', :'b_customer_id', :'b_vehicle_id', :'a_ro_current_status_id'), '23503', 'repair order cannot reference a status from another shop');
RESET ROLE;
SELECT pg_temp.reject(format('INSERT INTO appointments(shop_id,repair_order_id,title,phone,kind,starts_at,ends_at) VALUES (%L,%L,''Cross-shop appointment'',''+15550000022'',''service'',now(),now()+interval ''1 hour'')', :'b_shop_id', :'a_order_id'), '23503', 'appointment cannot reference another shop repair order');
SELECT id AS template_id FROM dvi_templates WHERE shop_id=:'b_shop_id' ORDER BY id LIMIT 1 \gset b_
SELECT pg_temp.reject(format('INSERT INTO dvi_inspections(shop_id,repair_order_id,template_id,version) VALUES (%L,%L,%L,999)', :'b_shop_id', :'a_order_id', :'b_template_id'), '23503', 'inspection cannot reference another shop repair order');
SELECT pg_temp.reject(format('INSERT INTO dvi_items(shop_id,dvi_id,category,title,condition) VALUES (%L,%L,''Constraint'',''Cross-shop inspection item'',''green'')', :'b_shop_id', :'a_dvi_id'), '23503', 'inspection item cannot reference another shop inspection');
SELECT pg_temp.reject(format('INSERT INTO messages(shop_id,customer_id,template_key,body) VALUES (%L,%L,''constraint_test'',''Cross-shop customer'')', :'b_shop_id', :'a_ro_customer_id'), '23503', 'message cannot reference another shop customer');
SELECT pg_temp.reject(format('INSERT INTO part_requests(shop_id,repair_order_id,title,quantity) VALUES (%L,%L,''Cross-shop part'',''1'')', :'b_shop_id', :'a_order_id'), '23503', 'part request cannot reference another shop repair order');
SELECT pg_temp.reject(format('INSERT INTO work_tasks(shop_id,repair_order_id,title) VALUES (%L,%L,''Cross-shop task'')', :'b_shop_id', :'a_order_id'), '23503', 'work task cannot reference another shop repair order');
INSERT INTO repair_orders(shop_id,customer_id,vehicle_id,ro_number,current_status_id)
VALUES (:'b_shop_id',:'b_customer_id',:'b_vehicle_id','SET-NULL-COMPOSITE-TEST',:'b_status_id')
RETURNING id AS delete_ro_id \gset b_
INSERT INTO audit_events(shop_id,repair_order_id,event_type,payload)
VALUES (:'b_shop_id',:'b_delete_ro_id','constraint_test','{}') RETURNING id AS audit_id \gset b_
DELETE FROM repair_orders WHERE id=:'b_delete_ro_id';
SELECT pg_temp.assert_true((SELECT repair_order_id IS NULL AND shop_id=:'b_shop_id' FROM audit_events WHERE id=:'b_audit_id'), 'composite SET NULL preserves audit event shop');
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.reject(format('SELECT portal_get(%L)', :'a_token'), '42501', 'anonymous cannot bypass portal server');
SELECT pg_temp.reject(format('SELECT portal_authorize_public(%L, %L, %L, %L, %L, %L)', :'a_token','[]','','','',''), '42501', 'anonymous cannot bypass approval server');
SELECT pg_temp.reject('SELECT consume_api_rate_limit(''portal_authorize'', ''subject'', 1, 10000)', '42501', 'anonymous cannot reset rate limits');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(portal_get('invalid') IS NULL, 'invalid token returns no inspection');
SELECT pg_temp.assert_true((SELECT jsonb_array_length(i->'media') FROM jsonb_array_elements(portal_get(:'a_token')->'items') i WHERE i->>'id'=:'a_item_id')=1, 'portal includes authorized photo metadata');
SELECT pg_temp.assert_true((SELECT (i->>'estimatedCostCents')::int FROM jsonb_array_elements(portal_get(:'a_token')->'items') i WHERE i->>'id'=:'a_item_id')=10000, 'published price remains fixed');
\set consent 'I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.'
SELECT jsonb_build_array(jsonb_build_object('itemId',:'a_item_id','approved',true), jsonb_build_object('itemId',:'b_item_id','approved',false))::text AS decisions \gset
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token','[]','typed:Test Customer','','',:'consent'), 'P0001', 'empty decisions rejected');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',jsonb_build_array(jsonb_build_object('itemId',:'a_item_id','approved',true)),'typed:Test Customer','','',:'consent'), 'P0001', 'partial decisions rejected');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',jsonb_build_array(jsonb_build_object('itemId',:'a_item_id','approved',true),jsonb_build_object('itemId',:'a_item_id','approved',true)),'typed:Test Customer','','',:'consent'), 'P0001', 'duplicate decisions rejected');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',replace(:'decisions','true','"true"'),'typed:Test Customer','','',:'consent'), 'P0001', 'string boolean rejected');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',replace(:'decisions',:'a_item_id',:'c_item_id'),'typed:Test Customer','','',:'consent'), 'P0001', 'healthy finding cannot replace required recommendation');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',:'decisions','','','',:'consent'), 'P0001', 'blank signature rejected');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',:'decisions','data:image/png;base64,YWJj','','',:'consent'), 'P0001', 'invalid PNG rejected');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',:'decisions','typed:Test Customer','','',''), 'P0001', 'blank consent rejected');
SELECT pg_temp.assert_true((portal_authorize(:'a_token',:'decisions','typed:Test Customer','','',:'consent')->>'approvedTotalCents')::int=10000, 'valid approval records exact total');
SELECT pg_temp.assert_true((SELECT (i->>'customerApproved')::boolean FROM jsonb_array_elements(portal_get(:'a_token')->'items') i WHERE i->>'id'=:'a_item_id'), 'decision survives portal reload');
SELECT pg_temp.reject(format('SELECT portal_authorize(%L,%L,%L,%L,%L,%L)', :'a_token',:'decisions','typed:Test Customer','','',:'consent'), 'P0001', 'approval replay rejected');
RESET ROLE;
-- Versioning and communication lifecycle through authenticated functions.
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT acknowledge_approval(:'a_dvi_id');
SELECT pg_temp.assert_true((SELECT advisor_acknowledged_at IS NOT NULL FROM dvi_inspections WHERE id=:'a_dvi_id'), 'advisor acknowledgment is durable');
SELECT dvi_revise(:'a_dvi_id', 'Additional tire work requested') AS dvi_id \gset revision_
SELECT pg_temp.assert_true((SELECT dvi_status='in_progress' FROM repair_orders WHERE id=:'a_order_id'), 'new revision resets approval gate');
SELECT pg_temp.assert_true((SELECT count(*)=3 FROM dvi_items WHERE dvi_id=:'revision_dvi_id'), 'revision copies complete inspection');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM dvi_items WHERE dvi_id=:'revision_dvi_id' AND customer_approved IS NOT NULL), 'revision never inherits consent');
SELECT save_dvi_item(dvi_id,category,title,condition,technician_notes,125,id,updated_at) FROM dvi_items WHERE dvi_id=:'revision_dvi_id' AND condition='red';
SELECT operations_action('submit_inspection',:'a_order_id');
SELECT operations_action('review_inspection',:'a_order_id');
SELECT dvi_send(:'revision_dvi_id')->>'token' AS token \gset revision_
SELECT pg_temp.assert_true((SELECT dvi_status='in_progress' FROM repair_orders WHERE id=:'a_order_id'), 'publishing alone does not claim sharing');
SELECT pg_temp.assert_true((SELECT currency_code='USD' FROM dvi_inspections WHERE id=:'revision_dvi_id'), 'published currency is snapshotted');
UPDATE shops SET currency_code='INR' WHERE id=:'a_shop_id';
SELECT pg_temp.assert_true((SELECT currency_code='USD' FROM dvi_inspections WHERE id=:'a_dvi_id'), 'shop currency change leaves earlier quote unchanged');
SELECT record_inspection_share(:'revision_dvi_id');
SELECT pg_temp.assert_true((SELECT dvi_status='sent' FROM repair_orders WHERE id=:'a_order_id'), 'share action enables shared state');
SELECT post_service_update(:'a_order_id','Waiting for a replacement tire; we will confirm the collection time.','delay');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(portal_get(:'a_token')->>'inspectionId'=:'revision_dvi_id', 'existing service link follows published revision');
SELECT pg_temp.assert_true(portal_get(:'revision_token')->>'inspectionId'=:'revision_dvi_id', 'additional service link resolves same latest version');
SELECT pg_temp.assert_true(jsonb_array_length(portal_get(:'a_token')->'versions')=2, 'prior receipt remains available');
SELECT pg_temp.assert_true(EXISTS(SELECT 1 FROM jsonb_array_elements(portal_get(:'a_token')->'timeline') e WHERE e->>'kind'='delay' AND e->>'message' LIKE 'Waiting for a replacement tire%'), 'explicit customer update appears in timeline');
SELECT pg_temp.reject(format('SELECT authorize_estimate(%L,%L,%L,%L,%L,%L,%L)', :'a_token',:'a_dvi_id',:'decisions','typed:Test Customer','','',:'consent'), 'P0001', 'stale displayed version rejected');
RESET ROLE;
SET ROLE authenticated;
SELECT revoke_service_links(:'a_order_id');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(portal_get(:'a_token') IS NULL AND portal_get(:'revision_token') IS NULL, 'revocation invalidates all service links');
RESET ROLE;
SET ROLE authenticated;
SELECT create_service_link(:'a_order_id')->>'token' AS token \gset fresh_
RESET ROLE;
-- Trigger protection also covers privileged storage cleanup, which bypasses RLS.
SELECT pg_temp.reject(format('DELETE FROM storage.objects WHERE name=%L', :'a_shop_id' || '/dvi/photo.jpg'), 'P0001', 'privileged cleanup cannot remove approved evidence');
UPDATE service_links SET expires_at=now()-interval '1 second' WHERE repair_order_id=:'a_order_id';
SET ROLE service_role;
SELECT pg_temp.assert_true(portal_get(:'fresh_token') IS NULL, 'expired token returns no data');
RESET ROLE;
ROLLBACK;

\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $$;
CREATE FUNCTION pg_temp.reject(query text,expected_state text,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN BEGIN EXECUTE query; EXCEPTION WHEN OTHERS THEN
IF SQLSTATE=expected_state THEN RAISE NOTICE 'PASS: %',label; RETURN; END IF;
RAISE EXCEPTION 'FAIL: % (%: %)',label,SQLSTATE,SQLERRM; END;
RAISE EXCEPTION 'FAIL: % (call succeeded)',label; END $$;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
('10000000-0000-4000-8000-000000000001','test-a@example.invalid','{"shop_name":"Test A"}'),
('20000000-0000-4000-8000-000000000002','test-b@example.invalid','{"shop_name":"Test B"}');
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT current_shop_id() AS shop_id \gset a_
SELECT pg_temp.assert_true((SELECT country_code IS NULL AND currency_code IS NULL AND distance_unit IS NULL FROM shops WHERE id=:'a_shop_id'),'new shops have no preset market');
SELECT quick_add_order('{"customer":{"firstName":"Search","lastName":"Owner","phoneMobile":"+14155552671"},"vehicle":{"year":2021,"make":"Toyota","model":"Camry"}}') AS order_id \gset a_
SELECT create_service_link(:'a_order_id')->>'token' AS token \gset a_
SELECT dvi_start(:'a_order_id',NULL) AS dvi_id \gset a_
SELECT save_dvi_item(:'a_dvi_id','Brakes','Brake pads','red','',NULL) AS item_id \gset a_
SELECT operations_action('submit_inspection',:'a_order_id');
SELECT operations_action('review_inspection',:'a_order_id');
SELECT pg_temp.reject(format('SELECT dvi_send(%L)',:'a_dvi_id'),'P0001','unpriced recommendations cannot be published');
SELECT save_dvi_item(dvi_id,category,title,condition,technician_notes,10,id,updated_at) FROM dvi_items WHERE id=:'a_item_id';
SELECT operations_action('submit_inspection',:'a_order_id');
SELECT operations_action('review_inspection',:'a_order_id');
SELECT pg_temp.reject(format('SELECT dvi_send(%L)',:'a_dvi_id'),'P0001','publishing requires selected shop locale');
RESET ROLE;
-- Synthetic records prove search occurs before pagination.
INSERT INTO repair_orders(shop_id,customer_id,vehicle_id,ro_number,current_status_id,status_updated_at,is_archived)
SELECT o.shop_id,o.customer_id,o.vehicle_id,CASE WHEN n=110 THEN 'LOOKUP-TARGET' ELSE 'HIST-'||n END,o.current_status_id,now()+make_interval(mins=>n),n=1
FROM repair_orders o CROSS JOIN generate_series(1,110) n WHERE o.id=:'a_order_id';
SET ROLE authenticated;
SELECT pg_temp.assert_true((search_orders('','active')->>'total')::int=110,'search returns full matching count beyond first page');
SELECT pg_temp.assert_true(jsonb_array_length(search_orders('','active')->'items')=100,'search page size enforced');
SELECT pg_temp.assert_true((search_orders('LOOKUP-TARGET','active')->>'total')::int=1,'search finds order beyond initial hundred');
SELECT pg_temp.assert_true((search_orders('','archived')->>'total')::int=1,'archive browser includes completed archived record');
SELECT pg_temp.assert_true((search_orders('%','all')->>'total')::int=0,'search wildcard input stays literal');
SELECT vehicle_id AS vehicle_id FROM repair_orders WHERE id=:'a_order_id' \gset a_
SELECT pg_temp.assert_true((search_orders('','all','all',0,100,:'a_vehicle_id')->>'total')::int=111,'vehicle history spans active and archived records');
SELECT pg_temp.reject(format('INSERT INTO service_documents(id,shop_id,repair_order_id,title,purpose,version,storage_key,content_type,byte_size,content_hash,author_id) VALUES(gen_random_uuid(),%L,%L,''bad'',''other'',1,''bad'',''application/pdf'',1,''hash'',auth.uid())',:'a_shop_id',:'a_order_id'),'42501','staff cannot bypass validated document upload endpoint');
RESET ROLE;
SELECT gen_random_uuid() AS id \gset doc_
SELECT :'a_shop_id'||'/'||:'a_order_id'||'/'||:'doc_id'||'.pdf' AS key \gset doc_
INSERT INTO storage.objects(bucket_id,name) VALUES('service-documents',:'doc_key');
SET ROLE service_role;
SELECT register_service_document(:'doc_id',:'a_shop_id',:'a_order_id','10000000-0000-4000-8000-000000000001','Estimate','estimate',:'doc_key','application/pdf',200,'sample-hash');
SELECT pg_temp.assert_true(register_service_document(:'doc_id',:'a_shop_id',:'a_order_id','10000000-0000-4000-8000-000000000001','Estimate','estimate',:'doc_key','application/pdf',200,'sample-hash')=:'doc_id','retrying same document is idempotent');
SELECT pg_temp.assert_true(jsonb_array_length(portal_documents(:'a_token'))=1,'customer token resolves shared document');
SELECT pg_temp.assert_true(jsonb_array_length(portal_documents('invalid'))=0,'invalid token gets no document metadata');
RESET ROLE;
SELECT pg_temp.reject(format('DELETE FROM storage.objects WHERE name=%L',:'doc_key'),'P0001','registered document cannot be deleted by cleanup');
SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT pg_temp.assert_true((search_orders('LOOKUP-TARGET','all')->>'total')::int=0,'full-shop search cannot cross tenants');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM service_documents WHERE id=:'doc_id'),'documents hidden from other shop');
SELECT revoke_service_document(:'doc_id');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(jsonb_array_length(portal_documents(:'a_token'))=1,'other shop cannot revoke document');
RESET ROLE;
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT revoke_service_document(:'doc_id');
SELECT pg_temp.assert_true((SELECT revoked_at IS NOT NULL FROM service_documents WHERE id=:'doc_id'),'revoked document retained in shop record');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true(jsonb_array_length(portal_documents(:'a_token'))=0,'revocation removes customer document access');
RESET ROLE;
SET ROLE authenticated;
UPDATE shops SET country_code='US',currency_code='USD',locale='en-US',distance_unit='mi' WHERE id=:'a_shop_id';
SELECT row_version AS version FROM repair_orders WHERE id=:'a_order_id' \gset total_
SELECT record_service_totals(:'a_order_id',10000,10500,'Invoice includes the documented completion amounts',:'total_version');
SELECT pg_temp.assert_true((SELECT performed_total_cents=10000 AND invoiced_total_cents=10500 AND dvi_status<>'approved' FROM repair_orders WHERE id=:'a_order_id'),'actual amounts recorded separately without forging approval');
SELECT pg_temp.reject(format('SELECT record_service_totals(%L,1,1,%L,%L)',:'a_order_id','Stale correction',:'total_version'),'P0001','actual total edits reject stale order version');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.assert_true((portal_get(:'a_token')->'totals'->>'invoicedCents')::int=10500,'customer page receives recorded invoice total separately');
RESET ROLE;
ROLLBACK;

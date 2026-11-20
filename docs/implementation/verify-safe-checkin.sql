-- Read-only release verification. Run after migration 0020; no application data is changed.
DO $verify$
DECLARE missing text; bad text;
BEGIN
 SELECT string_agg(name, ', ') INTO missing FROM unnest(ARRAY['work_tasks','labor_entries','part_requests','followups','appointments','service_conversations','invoices','payment_records','branch_access','stock_movements']) name
 WHERE NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=name AND c.relkind='r' AND c.relrowsecurity);
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='appointments' AND column_name='promised_pickup_at') THEN RAISE EXCEPTION 'Missing appointment pickup promise column'; END IF;
 IF missing IS NOT NULL THEN RAISE EXCEPTION 'Missing workflow table or RLS: %',missing; END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dvi_inspections' AND column_name='reviewed_at') OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dvi_inspections' AND column_name='reviewed_by') OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='part_requests' AND column_name='purchase_order') THEN RAISE EXCEPTION 'Missing workflow columns'; END IF;
 SELECT string_agg(signature, ', ') INTO bad FROM unnest(ARRAY['public.portal_conversation(text,text,integer)','public.request_replacement_link(text,text)','public.portal_collection(text,timestamp with time zone)','public.portal_billing(text)']) signature
 WHERE to_regprocedure(signature) IS NULL OR has_function_privilege('anon',to_regprocedure(signature),'EXECUTE') OR has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE') OR NOT has_function_privilege('service_role',to_regprocedure(signature),'EXECUTE');
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Missing customer RPC or incorrect service-only grants: %',bad; END IF;
 SELECT string_agg(signature, ', ') INTO bad FROM unnest(ARRAY['public.operations_action(text,uuid,jsonb)','public.available_branches()','public.manage_branch(text,uuid)','public.operations_report(boolean,integer)','public.customer_services(uuid)']) signature
 WHERE to_regprocedure(signature) IS NULL OR has_function_privilege('anon',to_regprocedure(signature),'EXECUTE') OR NOT has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE');
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Missing staff/customer-account RPC or incorrect grants: %',bad; END IF;
 WITH expected(name,arguments,hash) AS (VALUES
('correct_order_identity','p_order uuid, p_customer uuid, p_vehicle uuid, p_reason text, p_expected_version integer','ea2de2e21d2b0abae6e7bd400f2efd807a3b3b94d901dd5ec3140e94be80297d'),
('quick_add_order','p jsonb','f5d6e58dfa7de3f7f99bafedb76df932f256cb8e2309d14a315df821fb7d1405'),
('customer_services','p_order uuid','bb340a7351ebba3676b5ea987c55c23231eaa364b33fbe966e682cc0fbe7848a'),
('dvi_send','p_dvi uuid','e229543bd2e118946e0307b9cf7165990754f71780d612e90430dfd3e4e65c30'),
('guard_inspection_evidence','','4801b98adae91af66b35e9ea0ccc8b887048ecff89501c61cffd067db57d2e65'),
('guard_inspection_object','','2ca11e5297b4e7982d1fe94d026db2074e5dd5f99c8bdefe4da2f61e6af02dd7'),
('guard_issued_invoice_totals','','d8c9957a26bdb083586afbb7eacdd853439935372ee09875781874c1114f6c10'),
('guard_schedule_settings','','91f3bd724d6f5f6172b965ce8cb6eb74769691fc1372b9e6783bfb5dfa2d8685'),
('guard_work_completion','','91a72987021261da36c99f847c79702481b6675ff8b49a599b4bfec2da6e185f'),
('invalidate_inspection_review','','51791587e33af6bf3d1fe29ef42c75706768c187fffa3ed74f6cb915b963a2b4'),
('manage_branch','p_name text, p_shop uuid','408e07469f65d17264767b6a8853c2f47978c7ba997bf09fe0e86f20a149e519'),
('operations_action','p_action text, p_order uuid, p_data jsonb','b8a56a0a3a0c565622a4ccd77ec51cc8a3dedc3012460298aa04635ca5466cc1'),
('portal_authorize','p_token text, p_decisions jsonb, p_signature_key text, p_ip text, p_ua text, p_consent text','3ff0273063151b7dc952a8f8e97dc9c131758c888b7ef62e0b12762a166d024c'),
('portal_billing','p_token text','bda23bd38dff3405ce591e376b63d92b4ea334ccafacffff92d356de2278fedd'),
('portal_collection','p_token text, p_start timestamp with time zone','499df5b09f29c7cb3841b4d32d2feadafc04db65e32019a714896068937af8f7'),
('portal_conversation','p_token text, p_body text, p_rating integer','57868c1dbab212cf1732927b297c2aef2b0733ea8a8f8e52b399261a35436352'),
('portal_get','p_token text','caff2092ac4d3405eaf003ea96a7fc57f2312f56604acf91fe6cd0f15bff8814'),
('record_parts_stock','','90a3b860e538be69cc1e2c78bdca683156691442b1f477b48beac0709e80c6a6'),
('request_replacement_link','p_token text, p_phone text','bac3f744d8200f77e7caf2e26d8be8eb5c2b290c57dd0024444b49ec776a5df9'),
('save_dvi_item','p_dvi uuid, p_category text, p_title text, p_condition text, p_notes text, p_cost numeric, p_item uuid, p_expected_updated_at timestamp with time zone','9aaa09acd5967d7c5a2c92a5ca4feba9fa551ef9050896367345f4229f81b067'),
('schedule_estimate_followup','','b2631a304f7917d65e15589bf88d98ed2239e5d8531599846689a483f824833a'),
('schedule_service_feedback','','f4f5a0d01e3e3ff071dfea80ce75ef1cbea68d3c86ac3313f79f68817b61650e'),
('sync_approved_work','','8c8c518142da4fb7533f0ae6767739751ecb50ecb8b239bfed7d0e608ddddcd7')
 ) SELECT string_agg(e.name, ', ') INTO bad FROM expected e
 WHERE NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=e.name AND pg_get_function_identity_arguments(p.oid)=e.arguments AND encode(extensions.digest(p.prosrc,'sha256'),'hex')=e.hash);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Critical function body missing or different from release: %',bad; END IF;
 RAISE NOTICE 'PASS: persona workflow tables, RLS, columns, RPC grants and 23 critical function hashes match release 0020';
END
$verify$;

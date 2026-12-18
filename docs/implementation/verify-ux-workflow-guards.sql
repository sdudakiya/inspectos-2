-- Read-only release verification. Run after migration 0022; no application data is changed.
DO $verify$
DECLARE missing text; bad text;
BEGIN
 SELECT string_agg(name, ', ') INTO missing FROM unnest(ARRAY['work_tasks','labor_entries','part_requests','followups','appointments','service_conversations','invoices','payment_records','branch_access','stock_movements']) name
 WHERE NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=name AND c.relkind='r' AND c.relrowsecurity);
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='dvi_templates' AND indexname='dvi_templates_one_default_per_shop') THEN
   RAISE EXCEPTION 'Missing single-default template index';
 END IF;
 IF to_regprocedure('public.save_inspection_template(text,jsonb,boolean,uuid)') IS NULL
   OR has_function_privilege('anon','public.save_inspection_template(text,jsonb,boolean,uuid)','EXECUTE')
   OR NOT has_function_privilege('authenticated','public.save_inspection_template(text,jsonb,boolean,uuid)','EXECUTE') THEN
   RAISE EXCEPTION 'Missing inspection template RPC or incorrect execution grants';
 END IF;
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
('save_inspection_template','p_title text, p_categories jsonb, p_default boolean, p_template uuid','10dd258a4bd1b1ff5864d50e0192e902295645beafdd4450291e83a4f836ed2b'),
('transition_order','p_order uuid, p_status uuid, p_expected_version integer, p_eta_minutes integer, p_parts_vendor uuid, p_qc_signoff boolean, p_notes text, p_technician uuid, p_bay uuid','68cd6c2ffa00216fd1bdb8bfad554140b484b66efc78af512448e206cd0bbefe'),
('correct_order_identity','p_order uuid, p_customer uuid, p_vehicle uuid, p_reason text, p_expected_version integer','6bc9c5face55df5b9c5b134c7b0713eebbcffd1221edec8cb991e2af4d4e4b31'),
('quick_add_order','p jsonb','1526807312e1cae2f56548dbc4faf726bf287e3ba99ddfd8d46302f6957564a8'),
('customer_services','p_order uuid','bb340a7351ebba3676b5ea987c55c23231eaa364b33fbe966e682cc0fbe7848a'),
('dvi_send','p_dvi uuid','6e9c676c964025bf509fc9f68823da9cbf9e9474a6333abe72cab3dbf2bd3597'),
('guard_inspection_evidence','','4801b98adae91af66b35e9ea0ccc8b887048ecff89501c61cffd067db57d2e65'),
('guard_inspection_object','','2ca11e5297b4e7982d1fe94d026db2074e5dd5f99c8bdefe4da2f61e6af02dd7'),
('guard_issued_invoice_totals','','d8c9957a26bdb083586afbb7eacdd853439935372ee09875781874c1114f6c10'),
('guard_schedule_settings','','91f3bd724d6f5f6172b965ce8cb6eb74769691fc1372b9e6783bfb5dfa2d8685'),
('guard_work_completion','','91a72987021261da36c99f847c79702481b6675ff8b49a599b4bfec2da6e185f'),
('invalidate_inspection_review','','51791587e33af6bf3d1fe29ef42c75706768c187fffa3ed74f6cb915b963a2b4'),
('manage_branch','p_name text, p_shop uuid','408e07469f65d17264767b6a8853c2f47978c7ba997bf09fe0e86f20a149e519'),
('operations_action','p_action text, p_order uuid, p_data jsonb','c2d270b8ced1a04638c7089f33588f2a3fd4ce7f9c8067ac4136a66701684507'),
('portal_authorize','p_token text, p_decisions jsonb, p_signature_key text, p_ip text, p_ua text, p_consent text','d0a82b7289b0d002f6efb8a8b4dd439741cf7f70ec918ed38136287facc13905'),
('portal_billing','p_token text','bda23bd38dff3405ce591e376b63d92b4ea334ccafacffff92d356de2278fedd'),
('portal_collection','p_token text, p_start timestamp with time zone','29cee087423577d7e47b99bec80a6b2ee1bd989285cec28c05e448885fc64941'),
('portal_conversation','p_token text, p_body text, p_rating integer','57868c1dbab212cf1732927b297c2aef2b0733ea8a8f8e52b399261a35436352'),
('portal_get','p_token text','5c6e3270eafbb526aa040cc099de0aefed0970849e97dde0800134077ea7b66f'),
('record_parts_stock','','90a3b860e538be69cc1e2c78bdca683156691442b1f477b48beac0709e80c6a6'),
('request_replacement_link','p_token text, p_phone text','bac3f744d8200f77e7caf2e26d8be8eb5c2b290c57dd0024444b49ec776a5df9'),
('save_dvi_item','p_dvi uuid, p_category text, p_title text, p_condition text, p_notes text, p_cost numeric, p_item uuid, p_expected_updated_at timestamp with time zone','925175857bd9f6f5b70c1f5d19e64192b366b989aaa317b98381e5372a553bf5'),
('schedule_estimate_followup','','ae7b3a7171b344da2de161c601988bc73c1a613175cf4d78c774286d41bfcd7f'),
('schedule_service_feedback','','f4f5a0d01e3e3ff071dfea80ce75ef1cbea68d3c86ac3313f79f68817b61650e'),
('sync_approved_work','','8c8c518142da4fb7533f0ae6767739751ecb50ecb8b239bfed7d0e608ddddcd7')
 ) SELECT string_agg(e.name, ', ') INTO bad FROM expected e
 WHERE NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=e.name AND pg_get_function_identity_arguments(p.oid)=e.arguments AND encode(extensions.digest(p.prosrc,'sha256'),'hex')=e.hash);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Critical function body missing or different from release: %',bad; END IF;
 RAISE NOTICE 'PASS: persona workflow tables, RLS, columns, RPC grants and 25 critical function hashes match release 0022';
END
$verify$;

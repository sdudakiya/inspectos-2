-- Read-only release verification. Run after migration 0034; no application data is changed.
DO $verify$
DECLARE missing text; bad text;
BEGIN
 IF has_function_privilege('authenticated','public.manage_branch(text,uuid)','EXECUTE')
   OR has_function_privilege('authenticated','public.set_role_permissions(public.app_role,text[])','EXECUTE') THEN
   RAISE EXCEPTION 'Unscoped switching or unreviewed publishing still available';
 END IF;
 SELECT string_agg(name, ', ') INTO missing FROM unnest(ARRAY['work_tasks','labor_entries','part_requests','followups','appointments','service_conversations','invoices','payment_records','branch_access','stock_movements','app_role_permissions']) name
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
 SELECT string_agg(signature, ', ') INTO bad FROM unnest(ARRAY['public.portal_conversation(text,text,integer)','public.request_replacement_link(text,text)','public.portal_collection(text,timestamp with time zone)','public.portal_billing(text)','public.grant_app_manager(uuid,uuid)']) signature
 WHERE to_regprocedure(signature) IS NULL OR has_function_privilege('anon',to_regprocedure(signature),'EXECUTE') OR has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE') OR NOT has_function_privilege('service_role',to_regprocedure(signature),'EXECUTE');
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Missing customer/admin RPC or incorrect service-only grants: %',bad; END IF;
 SELECT string_agg(signature, ', ') INTO bad FROM unnest(ARRAY['public.create_dvi_finding(uuid,text,text,text,text,numeric,uuid)','public.stock_balances(integer)','public.repair_context(uuid)','public.work_queue_page(text,integer)','public.operations_action(text,uuid,jsonb)','public.available_branches()','public.operations_report(boolean,integer)','public.customer_services(uuid)','public.my_permissions()','public.admin_change(text,jsonb)','public.admin_read(text,uuid)']) signature
 WHERE to_regprocedure(signature) IS NULL OR has_function_privilege('anon',to_regprocedure(signature),'EXECUTE') OR NOT has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE');
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Missing staff/customer-account RPC or incorrect grants: %',bad; END IF;
 IF (SELECT count(*) FROM pg_trigger WHERE tgname='archived_inspection_guard'
     AND tgrelid IN ('public.dvi_inspections'::regclass,'public.dvi_items'::regclass,'public.dvi_media'::regclass)
     AND tgfoid='public.guard_archived_inspection()'::regprocedure AND tgenabled IN ('O','A')) <> 3 THEN
   RAISE EXCEPTION 'Missing or disabled archived inspection guard';
 END IF;
 IF NOT EXISTS(SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
     WHERE t.tgrelid='public.appointments'::regclass AND t.tgname='enforce_collection'
       AND t.tgenabled IN ('O','A') AND p.oid='shop_admin.guard_handover()'::regprocedure
       AND encode(extensions.digest(p.prosrc,'sha256'),'hex')='d485f89fc6afdf0648bbc9de091b60ac841b5e8c2115c224d3467b1108b23478') THEN
   RAISE EXCEPTION 'Missing or outdated collection guard';
 END IF;
 WITH expected(name,arguments,hash) AS (VALUES
('stock_balances','p_page integer','5f6c77ce68a9d2978519daad108cd1398d8b348db6853a0280e7929f29d1cd7a'),
('repair_context','p_order uuid','50d8535480a6808e84ddd48c49cec7682291d9e5b10f69521cbd61456c30c82b'),
('work_queue_page','p_queue text, p_page integer','ee96ad8af99d87c2b0f3fb7b4c35b4fc24070e45ea1d1581556fe17d9db53cab'),
('admin_change','action_name text, payload jsonb','1d6b777569fbe5f3d14c4f4df74b4267bce6241bd3337489187091b88740163a'),
('create_dvi_finding','p_dvi uuid, p_category text, p_title text, p_condition text, p_notes text, p_cost numeric, p_request_id uuid','625ba429caa728a3dab1174b890d230f9b23eaeef8f6a7dae8572a4262e063c3'),
('save_inspection_template','p_title text, p_categories jsonb, p_default boolean, p_template uuid','10dd258a4bd1b1ff5864d50e0192e902295645beafdd4450291e83a4f836ed2b'),
('transition_order','p_order uuid, p_status uuid, p_expected_version integer, p_eta_minutes integer, p_parts_vendor uuid, p_qc_signoff boolean, p_notes text, p_technician uuid, p_bay uuid','68cd6c2ffa00216fd1bdb8bfad554140b484b66efc78af512448e206cd0bbefe'),
('correct_order_identity','p_order uuid, p_customer uuid, p_vehicle uuid, p_reason text, p_expected_version integer','6bc9c5face55df5b9c5b134c7b0713eebbcffd1221edec8cb991e2af4d4e4b31'),
('quick_add_order','p jsonb','1526807312e1cae2f56548dbc4faf726bf287e3ba99ddfd8d46302f6957564a8'),
('customer_services','p_order uuid','bb340a7351ebba3676b5ea987c55c23231eaa364b33fbe966e682cc0fbe7848a'),
('dvi_send','p_dvi uuid','34dc4cf46101c30d16464e0beba0c07ae1969ef26856e5152d974769f8ba66d3'),
('dvi_start','p_order uuid, p_template uuid','4fc48b9ed6d18aa90e2736ef18acbaca6da3908e2ec9ca23e9e653490f9cad2b'),
('guard_archived_inspection','','2f3b5012eef29f79b202e1d77e9d99d64bcc7c233c288d0acb50370f5721cafd'),
('guard_inspection_evidence','','4801b98adae91af66b35e9ea0ccc8b887048ecff89501c61cffd067db57d2e65'),
('guard_inspection_object','','cc6ed1d3e127d079622d53ea569cba696a33016434986f48ad0f10c7a53a2aa4'),
('guard_issued_invoice_totals','','d8c9957a26bdb083586afbb7eacdd853439935372ee09875781874c1114f6c10'),
('guard_schedule_settings','','91f3bd724d6f5f6172b965ce8cb6eb74769691fc1372b9e6783bfb5dfa2d8685'),
('guard_work_completion','','91a72987021261da36c99f847c79702481b6675ff8b49a599b4bfec2da6e185f'),
('invalidate_inspection_review','','51791587e33af6bf3d1fe29ef42c75706768c187fffa3ed74f6cb915b963a2b4'),
('assign_advisor','p_order uuid, p_advisor uuid','3f91450708abf85782031bdba5723ff37803902aa1ef7d9e88f034546def4800'),
('grant_app_manager','p_user_id uuid, p_shop_id uuid','f38f430c056de67528858c9d22bfc7041d122d1dda84c29eca7c7567f455b100'),
('has_permission','_perm text','84dd3352e42f1b2cbc7da69dd49f007ee1376c83a0b628623829d69a3e312232'),
('manage_branch','p_name text, p_shop uuid','0cf1dca5c20a6a1e60f3223304b2ae3b4f6823f2a32d7959c2a23adaf6e6ba6f'),
('my_permissions','','3d5e8edec4d1f7b28f56b5ecf9e1ed4aebb44739d9dd4c68b3930ea108ca530d'),
('operations_action','p_action text, p_order uuid, p_data jsonb','68123c6f776b2c0172ffd74d23f48fc3e012322da8d19fc822460173966bd58a'),
('post_service_update','p_order uuid, p_message text, p_kind text','6389f4304167cd8499429f35a41b6eeb55594b3dcfe4dad136a6e3a896b3530b'),
('role_permissions','_role app_role','0dd33ea39e8ab1ef33e94cede023261b6bb818da101813d839e00c107aa2d0a1'),
('set_role_permissions','p_role app_role, p_permissions text[]','dd8d960e9322d131069d452c2876ef91e950bd7f0339dce57a1f6c068ab3c965'),
('set_staff_active','p_user_id uuid, p_active boolean','f01620c1951d82bc64160efbac9131449161b886443bbfd4bb9cad4678b26cc2'),
('portal_authorize','p_token text, p_decisions jsonb, p_signature_key text, p_ip text, p_ua text, p_consent text','d0a82b7289b0d002f6efb8a8b4dd439741cf7f70ec918ed38136287facc13905'),
('portal_billing','p_token text','bda23bd38dff3405ce591e376b63d92b4ea334ccafacffff92d356de2278fedd'),
('portal_collection','p_token text, p_start timestamp with time zone','afeb0b011819ffead0fdf92c71fc9056c035976c345141327195778cffb7fd7f'),
('portal_conversation','p_token text, p_body text, p_rating integer','57868c1dbab212cf1732927b297c2aef2b0733ea8a8f8e52b399261a35436352'),
('portal_get','p_token text','dbfdff2094bd086a2db0169fe3a80ef2859b4c08846d10176bbba72a5e45fbd6'),
('record_parts_stock','','90a3b860e538be69cc1e2c78bdca683156691442b1f477b48beac0709e80c6a6'),
('request_replacement_link','p_token text, p_phone text','bac3f744d8200f77e7caf2e26d8be8eb5c2b290c57dd0024444b49ec776a5df9'),
('save_dvi_item','p_dvi uuid, p_category text, p_title text, p_condition text, p_notes text, p_cost numeric, p_item uuid, p_expected_updated_at timestamp with time zone','00f3a396e5c5f14ae4f29e3e8efccc74e5c7f376655331028b0fa2ab2cb5818e'),
('schedule_estimate_followup','','ae7b3a7171b344da2de161c601988bc73c1a613175cf4d78c774286d41bfcd7f'),
('schedule_service_feedback','','f4f5a0d01e3e3ff071dfea80ce75ef1cbea68d3c86ac3313f79f68817b61650e'),
('sync_approved_work','','8c8c518142da4fb7533f0ae6767739751ecb50ecb8b239bfed7d0e608ddddcd7')
 ) SELECT string_agg(e.name, ', ') INTO bad FROM expected e
 WHERE NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=e.name AND pg_get_function_identity_arguments(p.oid)=e.arguments AND encode(extensions.digest(p.prosrc,'sha256'),'hex')=e.hash);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Critical function body missing or different from release: %',bad; END IF;
 RAISE NOTICE 'PASS: persona workflow tables, RLS, columns, RPC grants and critical function hashes match release 0034';
END
$verify$;

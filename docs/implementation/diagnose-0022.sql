-- Read-only. Returns no customer data or function bodies.
WITH expected(name, args, old_hash, target_hash) AS (VALUES
('transition_order','p_order uuid, p_status uuid, p_expected_version integer, p_eta_minutes integer, p_parts_vendor uuid, p_qc_signoff boolean, p_notes text, p_technician uuid, p_bay uuid','b88361144ea9415c1350ff1189895d5916203660b33b579ff0ae10bdaa50f152','68cd6c2ffa00216fd1bdb8bfad554140b484b66efc78af512448e206cd0bbefe'),
('portal_authorize','p_token text, p_decisions jsonb, p_signature_key text, p_ip text, p_ua text, p_consent text','3ff0273063151b7dc952a8f8e97dc9c131758c888b7ef62e0b12762a166d024c','d0a82b7289b0d002f6efb8a8b4dd439741cf7f70ec918ed38136287facc13905'),
('portal_get','p_token text','caff2092ac4d3405eaf003ea96a7fc57f2312f56604acf91fe6cd0f15bff8814','5c6e3270eafbb526aa040cc099de0aefed0970849e97dde0800134077ea7b66f'),
('operations_action','p_action text, p_order uuid, p_data jsonb','500a0301d3fc9d143bbd9ff6d3dfdef49a62043d4e6878e181d70ecb48f5618a','c2d270b8ced1a04638c7089f33588f2a3fd4ce7f9c8067ac4136a66701684507'),
('seed_shop','p_shop uuid, p_with_samples boolean','68653660bc3e9968f892446e331114a732634b92687514710ae8e87998e37e48','61c48ae1be87ac07aae0d5b89726e36c77d5ebbf55c43c7e162a569fe78d0330'),
('portal_collection','p_token text, p_start timestamp with time zone','499df5b09f29c7cb3841b4d32d2feadafc04db65e32019a714896068937af8f7','29cee087423577d7e47b99bec80a6b2ee1bd989285cec28c05e448885fc64941'),
('schedule_estimate_followup','','b2631a304f7917d65e15589bf88d98ed2239e5d8531599846689a483f824833a','ae7b3a7171b344da2de161c601988bc73c1a613175cf4d78c774286d41bfcd7f'),
('consume_api_rate_limit','p_bucket text, p_subject text, p_window_seconds integer, p_max_requests integer','545203f64bae610427340b8a1b3a2c320c2d2a7e9be13caf0cb83a0a9c30e6a6','17822fb2067ca94c4715e6e13fa5c7dd0f3bb73f6f51ffcd8bad435ab5df7774')
), checked AS (
 SELECT e.*, encode(extensions.digest(p.prosrc,'sha256'),'hex') AS actual
 FROM expected e LEFT JOIN pg_catalog.pg_proc p ON p.pronamespace='public'::regnamespace
 AND p.proname=e.name AND pg_get_function_identity_arguments(p.oid)=e.args
)
SELECT name, CASE actual WHEN target_hash THEN 'current' WHEN old_hash THEN 'pre-0022'
 ELSE CASE WHEN actual IS NULL THEN 'missing or signature changed' ELSE 'different body' END END AS status,
 actual AS actual_sha256,
 EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='appointments' AND column_name='customer_id') AS customer_column,
 EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='appointments' AND column_name='vehicle_id') AS vehicle_column
 FROM checked ORDER BY name;

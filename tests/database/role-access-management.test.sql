\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert_true(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', label; END IF;
  RAISE NOTICE 'PASS: %', label;
END $$;

CREATE FUNCTION pg_temp.reject(query text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE query;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'PASS: % (%: %)', label, SQLSTATE, SQLERRM;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: % (call succeeded)', label;
END $$;

-- Seed two independent shops (owners) and a platform user to be promoted by service_role.
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  ('91000000-0000-4000-8000-000000000001', 'owner-1@example.invalid', '{"shop_name":"Shop One"}'),
  ('92000000-0000-4000-8000-000000000002', 'owner-2@example.invalid', '{"shop_name":"Shop Two"}'),
  ('93000000-0000-4000-8000-000000000003', 'platform-admin@example.invalid', '{"account_kind":"customer"}');

SELECT pg_temp.assert_true(
  NOT EXISTS(SELECT 1 FROM profiles WHERE id = '93000000-0000-4000-8000-000000000003'),
  'platform user starts with no staff/shop profile'
);

-- Organic signup creates owner, never app_manager.
SELECT pg_temp.assert_true(
  (SELECT role = 'owner' FROM user_roles WHERE user_id = '91000000-0000-4000-8000-000000000001'),
  'organic signup creates owner role'
);

-- Inviting app_manager via staff_invites is blocked by schema constraint.
SELECT pg_temp.reject(
  $$INSERT INTO staff_invites(shop_id, email, role)
    SELECT shop_id, 'bad-invite@example.invalid', 'app_manager'
    FROM profiles WHERE id = '91000000-0000-4000-8000-000000000001'$$,
  'staff_invites blocks app_manager invitations'
);

-- Provision app_manager only via service_role helper.
SET ROLE service_role;
SELECT public.grant_app_manager(
  '93000000-0000-4000-8000-000000000003',
  (SELECT shop_id FROM profiles WHERE id = '91000000-0000-4000-8000-000000000001')
);
RESET ROLE;

-- Invite technician and parts_specialist into Shop One & Shop Two.
INSERT INTO staff_invites(shop_id, email, role)
SELECT shop_id, 'tech-1@example.invalid', 'technician'
FROM profiles WHERE id = '91000000-0000-4000-8000-000000000001';
INSERT INTO staff_invites(shop_id, email, role)
SELECT shop_id, 'parts-1@example.invalid', 'parts_specialist'
FROM profiles WHERE id = '91000000-0000-4000-8000-000000000001';
INSERT INTO staff_invites(shop_id, email, role)
SELECT shop_id, 'tech-2@example.invalid', 'technician'
FROM profiles WHERE id = '92000000-0000-4000-8000-000000000002';

INSERT INTO auth.users(id, email) VALUES
  ('94000000-0000-4000-8000-000000000004', 'tech-1@example.invalid'),
  ('95000000-0000-4000-8000-000000000005', 'parts-1@example.invalid'),
  ('96000000-0000-4000-8000-000000000006', 'tech-2@example.invalid');

-- Owner cannot access roles.manage or modify app_manager.
SET request.jwt.claim.sub = '91000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT pg_temp.assert_true(NOT has_permission('roles.manage'), 'owner does not have roles.manage');
SELECT pg_temp.reject(
  $$SELECT public.set_role_permissions('technician', ARRAY['board.view']) $$,
  'owner cannot update role permissions'
);
SELECT pg_temp.reject(
  $$SELECT public.set_staff_active('93000000-0000-4000-8000-000000000003', false)$$,
  'owner cannot deactivate app_manager'
);
SELECT pg_temp.reject(
  $$SELECT operations_action('staff_role', NULL, '{"userId":"93000000-0000-4000-8000-000000000003","role":"advisor"}')$$,
  'owner cannot change app_manager role'
);

-- Create an RO with followups and conversations in Shop One for visibility checks.
SELECT quick_add_order('{"customer":{"firstName":"Vis","lastName":"Cust","phoneMobile":"+14155552699"},"vehicle":{"year":2022,"make":"Honda","model":"Civic"}}') AS ro \gset
SELECT operations_action('followup', :'ro', '{"title":"Call back","kind":"general","dueAt":"2027-01-01T10:00:00Z"}');
SELECT operations_action('reply', :'ro', '{"body":"Advisor note"}');
RESET ROLE;

-- Technician & Parts visibility checks (RLS & RPCs).
SET request.jwt.claim.sub = '94000000-0000-4000-8000-000000000004';
SET ROLE authenticated;
SELECT pg_temp.assert_true((SELECT count(*) = 0 FROM followups WHERE repair_order_id = :'ro'), 'technician cannot read followups');
SELECT pg_temp.assert_true((SELECT count(*) = 0 FROM service_conversations WHERE repair_order_id = :'ro'), 'technician cannot read service_conversations');
SELECT pg_temp.reject(format('SELECT post_service_update(%L, ''Tech update'', ''progress'')', :'ro'), 'technician cannot post customer service update');
SELECT pg_temp.reject(format('SELECT assign_advisor(%L, NULL)', :'ro'), 'technician cannot reassign service advisor');
RESET ROLE;

SET request.jwt.claim.sub = '95000000-0000-4000-8000-000000000005';
SET ROLE authenticated;
SELECT pg_temp.assert_true((SELECT count(*) = 0 FROM followups WHERE repair_order_id = :'ro'), 'parts specialist cannot read followups');
SELECT pg_temp.assert_true((SELECT count(*) = 0 FROM service_conversations WHERE repair_order_id = :'ro'), 'parts specialist cannot read service_conversations');
SELECT pg_temp.reject(format('SELECT post_service_update(%L, ''Parts update'', ''progress'')', :'ro'), 'parts specialist cannot post customer service update');
SELECT pg_temp.reject(format('SELECT assign_advisor(%L, NULL)', :'ro'), 'parts specialist cannot reassign service advisor');
RESET ROLE;

-- Application manager checks: global role permission edits & guardrails.
SET request.jwt.claim.sub = '93000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
SELECT pg_temp.assert_true(has_permission('roles.manage') AND 'roles.manage' = ANY(my_permissions()), 'app_manager holds roles.manage');
SELECT pg_temp.reject(
  $$SELECT public.set_role_permissions('owner', ARRAY['board.view','roles.manage'])$$,
  'roles.manage cannot be granted to other roles'
);
SELECT pg_temp.reject(
  $$SELECT public.set_role_permissions('app_manager', ARRAY['board.view'])$$,
  'app_manager permissions cannot be modified'
);

-- Globally disable ro.transition for technician and verify across both Shop One and Shop Two.
SELECT pg_temp.reject($$SELECT public.set_role_permissions('technician',ARRAY['board.view'])$$,'unreviewed edits denied');
SELECT admin_change('draft',jsonb_build_object('base',admin_read('permissions')->'base','value',
 jsonb_set(admin_read('permissions')->'rules','{roles,technician}','["board.view","dvi.view","repair.perform"]')));
SELECT admin_change('publish',jsonb_build_object('reason','Test reviewed change','value',admin_read('permissions')->'draft'->'rules','impact',admin_read('impact_revoke'),'enabled',false));
SELECT pg_temp.assert_true(
  EXISTS(SELECT 1 FROM audit_events WHERE event_type = 'ROLE_PERMISSIONS_UPDATED' AND payload->>'role' = 'technician'),
  'role permission change is audited'
);
RESET ROLE;

SET request.jwt.claim.sub = '94000000-0000-4000-8000-000000000004';
SET ROLE authenticated;
SELECT pg_temp.assert_true(NOT has_permission('ro.transition') AND NOT ('ro.transition' = ANY(my_permissions())), 'shop 1 technician reflects updated global permissions');
RESET ROLE;

SET request.jwt.claim.sub = '96000000-0000-4000-8000-000000000006';
SET ROLE authenticated;
SELECT pg_temp.assert_true(NOT has_permission('ro.transition') AND has_permission('repair.perform') AND NOT has_permission('dvi.edit'), 'shop 2 technician reflects updated global permissions');
RESET ROLE;

ROLLBACK;

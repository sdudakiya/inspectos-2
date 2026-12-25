\set ON_ERROR_STOP on
BEGIN;

INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  ('96000000-0000-4000-8000-000000000010', 'matrix-owner@example.invalid', '{"shop_name":"Matrix QA"}'),
  ('96000000-0000-4000-8000-000000000011', 'matrix-customer@example.invalid', '{"account_kind":"customer"}'),
  ('96000000-0000-4000-8000-000000000012', 'matrix-manager@example.invalid', '{"account_kind":"customer"}'),
  ('96130000-0000-4000-8000-000000000013', 'matrix-other-owner@example.invalid', '{"shop_name":"Other Matrix QA"}');

SELECT shop_id AS shop FROM profiles WHERE id='96000000-0000-4000-8000-000000000010' \gset
SELECT shop_id AS other_shop FROM profiles WHERE id='96130000-0000-4000-8000-000000000013' \gset
SET ROLE service_role;
SELECT grant_app_manager('96000000-0000-4000-8000-000000000012', :'shop');
RESET ROLE;

CREATE TEMP TABLE role_matrix_actors(role public.app_role PRIMARY KEY, actor uuid NOT NULL);
GRANT SELECT ON role_matrix_actors TO authenticated;
INSERT INTO role_matrix_actors VALUES
  ('owner', '96000000-0000-4000-8000-000000000010'),
  ('app_manager', '96000000-0000-4000-8000-000000000012');
INSERT INTO role_matrix_actors VALUES
  ('mso_admin', '96000000-0000-4000-8000-000000000014'),
  ('advisor', '96000000-0000-4000-8000-000000000015'),
  ('technician', '96000000-0000-4000-8000-000000000016'),
  ('parts_specialist', '96000000-0000-4000-8000-000000000017'),
  ('quality_analyst', '96000000-0000-4000-8000-000000000018');

INSERT INTO staff_invites(shop_id, email, role)
  SELECT :'shop', 'matrix-' || role || '@example.invalid', role
  FROM role_matrix_actors WHERE role NOT IN ('owner','app_manager');
INSERT INTO auth.users(id, email)
  SELECT actor, 'matrix-' || role || '@example.invalid'
  FROM role_matrix_actors WHERE role NOT IN ('owner','app_manager');

SELECT count(*) AS matrix_size FROM app_role_permissions \gset
SELECT set_config('test.matrix_size', :'matrix_size', true);
SELECT set_config('test.other_shop', :'other_shop', true);

DO $$
BEGIN
  IF has_table_privilege('anon','public.app_role_permissions','SELECT') THEN
    RAISE EXCEPTION 'Anonymous users must not have SELECT access';
  END IF;
END $$;

SET ROLE authenticated;
DO $$
DECLARE
  actor_record record;
  visible_roles public.app_role[];
BEGIN
  FOR actor_record IN SELECT * FROM role_matrix_actors LOOP
    PERFORM set_config('request.jwt.claim.sub', actor_record.actor::text, true);
    IF workspace_role() IS DISTINCT FROM actor_record.role OR cardinality(my_permissions()) = 0 THEN
      RAISE EXCEPTION 'Could not load the expected workspace access for %', actor_record.role;
    END IF;

    SELECT array_agg(DISTINCT role) INTO visible_roles FROM app_role_permissions;
    IF actor_record.role = 'app_manager' THEN
      IF (SELECT count(*) FROM app_role_permissions) <> current_setting('test.matrix_size')::int
        OR NOT has_permission('roles.manage') THEN
        RAISE EXCEPTION 'Access manager must be able to read the entire matrix';
      END IF;
    ELSIF visible_roles IS DISTINCT FROM ARRAY[actor_record.role] OR has_permission('roles.manage') THEN
      RAISE EXCEPTION '% saw incorrect role permissions: %', actor_record.role, visible_roles;
    END IF;
    RAISE NOTICE 'PASS: % can read only its authorized role permissions', actor_record.role;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', '96000000-0000-4000-8000-000000000011', true);
  IF EXISTS (SELECT FROM app_role_permissions) THEN
    RAISE EXCEPTION 'Customer signup must not grant matrix access';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '96000000-0000-4000-8000-000000000010', true);
  PERFORM set_config('request.headers', json_build_object('x-shop-id',current_setting('test.other_shop'))::text, true);
  IF EXISTS (SELECT FROM app_role_permissions) THEN
    RAISE EXCEPTION 'An unauthorized workspace must not grant matrix access';
  END IF;
END $$;
RESET ROLE;

UPDATE public.profiles SET is_active=false WHERE id='96000000-0000-4000-8000-000000000016';
SELECT set_config('request.headers', '{}', true);
SELECT set_config('request.jwt.claim.sub', '96000000-0000-4000-8000-000000000016', true);
SET ROLE authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT FROM app_role_permissions) THEN
    RAISE EXCEPTION 'Inactive staff must not retain matrix access';
  END IF;
END $$;
RESET ROLE;

ROLLBACK;

-- Global role-level access management restricted to the platform-wide app_manager role,
-- plus tightened read/write visibility gates across operational tables and RPCs.

CREATE TABLE public.app_role_permissions (
  role public.app_role NOT NULL,
  permission text NOT NULL CHECK (
    permission IN (
      'board.view',
      'ro.create',
      'ro.transition',
      'ro.reopen',
      'ro.archive',
      'ro.assign_bay',
      'dvi.view',
      'dvi.edit',
      'dvi.send',
      'qc.signoff',
      'messages.view',
      'messages.send',
      'customers.consent',
      'parts.manage',
      'settings.shop',
      'settings.pipeline',
      'staff.manage',
      'reports.shop',
      'reports.mso',
      'roles.manage'
    )
  ),
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, permission)
);

ALTER TABLE public.app_role_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_role_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_role_permissions TO authenticated;
CREATE POLICY app_role_permissions_read ON public.app_role_permissions
  FOR SELECT TO authenticated USING (true);

--> statement-breakpoint

INSERT INTO public.app_role_permissions (role, permission, enabled)
SELECT r.role, p.perm,
  CASE r.role
    WHEN 'app_manager' THEN true
    WHEN 'mso_admin' THEN p.perm <> 'roles.manage'
    WHEN 'owner' THEN p.perm NOT IN ('reports.mso', 'roles.manage')
    WHEN 'advisor' THEN p.perm IN (
      'board.view','ro.create','ro.transition','ro.assign_bay','ro.archive',
      'dvi.view','dvi.edit','dvi.send','qc.signoff',
      'messages.view','messages.send','customers.consent','reports.shop'
    )
    WHEN 'technician' THEN p.perm IN ('board.view','ro.transition','dvi.view','dvi.edit','qc.signoff')
    WHEN 'parts_specialist' THEN p.perm IN ('board.view','parts.manage','ro.transition')
  END
FROM unnest(ARRAY['app_manager','mso_admin','owner','advisor','technician','parts_specialist']::public.app_role[]) AS r(role)
CROSS JOIN unnest(ARRAY[
  'board.view','ro.create','ro.transition','ro.reopen','ro.archive','ro.assign_bay',
  'dvi.view','dvi.edit','dvi.send','qc.signoff','messages.view','messages.send',
  'customers.consent','parts.manage','settings.shop','settings.pipeline',
  'staff.manage','reports.shop','reports.mso','roles.manage'
]) AS p(perm)
ON CONFLICT (role, permission) DO NOTHING;

--> statement-breakpoint

-- Must be STABLE (no longer IMMUTABLE) since it reads app_role_permissions.
CREATE OR REPLACE FUNCTION public.role_permissions(_role public.app_role) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg(permission ORDER BY permission), ARRAY[]::text[])
  FROM public.app_role_permissions
  WHERE role = _role
    AND enabled
    AND (permission <> 'roles.manage' OR _role = 'app_manager')
$$;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.has_permission(_perm text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = auth.uid()
      AND p.is_active
      AND ur.shop_id = p.shop_id
      AND (
        (_perm = 'roles.manage' AND ur.role = 'app_manager')
        OR (
          _perm <> 'roles.manage'
          AND EXISTS (
            SELECT 1
            FROM public.app_role_permissions arp
            WHERE arp.role = ur.role
              AND arp.permission = _perm
              AND arp.enabled
          )
        )
      )
  )
$$;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.my_permissions() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (
      SELECT array_agg(DISTINCT perm ORDER BY perm)
      FROM (
        SELECT arp.permission AS perm
        FROM public.user_roles ur
        JOIN public.profiles p ON p.id = ur.user_id
        JOIN public.app_role_permissions arp ON arp.role = ur.role AND arp.enabled
        WHERE ur.user_id = auth.uid()
          AND p.is_active
          AND ur.shop_id = p.shop_id
          AND (arp.permission <> 'roles.manage' OR ur.role = 'app_manager')
        UNION
        SELECT 'roles.manage'::text
        FROM public.user_roles ur
        JOIN public.profiles p ON p.id = ur.user_id
        WHERE ur.user_id = auth.uid()
          AND p.is_active
          AND ur.shop_id = p.shop_id
          AND ur.role = 'app_manager'
      ) perms
    ),
    ARRAY[]::text[]
  )
$$;
REVOKE ALL ON FUNCTION public.my_permissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_permissions() TO authenticated;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.set_role_permissions(p_role public.app_role, p_permissions text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := public.require_permission('roles.manage');
  v_perm text;
BEGIN
  IF p_role IS NULL OR p_permissions IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Role and permissions are required';
  END IF;
  IF p_role = 'app_manager' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'Application manager permissions cannot be modified';
  END IF;
  FOREACH v_perm IN ARRAY p_permissions LOOP
    IF v_perm = 'roles.manage' THEN
      RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'Only the application manager role can manage access settings';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.app_role_permissions WHERE role = p_role AND permission = v_perm
    ) THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Unknown permission: ' || coalesce(v_perm, '');
    END IF;
  END LOOP;

  UPDATE public.app_role_permissions
  SET enabled = (permission = ANY(p_permissions) AND permission <> 'roles.manage'),
      updated_by = auth.uid(),
      updated_at = now()
  WHERE role = p_role;

  INSERT INTO public.audit_events (shop_id, user_id, event_type, payload)
  VALUES (
    v_shop,
    auth.uid(),
    'ROLE_PERMISSIONS_UPDATED',
    jsonb_build_object('role', p_role::text, 'permissions', to_jsonb(p_permissions))
  );
END $$;
REVOKE ALL ON FUNCTION public.set_role_permissions(public.app_role, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_role_permissions(public.app_role, text[]) TO authenticated;

--> statement-breakpoint

-- Application managers cannot be invited via shop invites or modified via shop staff management.
ALTER TABLE public.staff_invites DROP CONSTRAINT IF EXISTS staff_invites_no_app_manager;
ALTER TABLE public.staff_invites ADD CONSTRAINT staff_invites_no_app_manager CHECK (role <> 'app_manager');

CREATE OR REPLACE FUNCTION public.set_staff_active(p_user_id uuid, p_active boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_shop uuid := public.require_permission('staff.manage');
BEGIN
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'You cannot deactivate your own account';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'app_manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'Application managers cannot be modified here';
  END IF;

  UPDATE public.profiles
  SET is_active = p_active
  WHERE id = p_user_id AND shop_id = v_shop;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Staff member not found';
  END IF;
END
$$;
REVOKE EXECUTE ON FUNCTION public.set_staff_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_staff_active(uuid, boolean) TO authenticated;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.grant_app_manager(p_user_id uuid, p_shop_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_shop uuid;
  v_email text;
  v_first text;
  v_last text;
BEGIN
  SELECT u.email,
         coalesce(u.raw_user_meta_data->>'first_name', split_part(coalesce(u.raw_user_meta_data->>'full_name', ''), ' ', 1), ''),
         coalesce(u.raw_user_meta_data->>'last_name', '')
  INTO v_email, v_first, v_last
  FROM auth.users u
  WHERE u.id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Auth user not found';
  END IF;

  IF p_shop_id IS NOT NULL THEN
    PERFORM 1 FROM public.shops WHERE id = p_shop_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Shop not found';
    END IF;
    v_shop := p_shop_id;
  ELSE
    SELECT shop_id INTO v_shop FROM public.profiles WHERE id = p_user_id;
    IF v_shop IS NULL THEN
      SELECT id INTO v_shop FROM public.shops ORDER BY created_at LIMIT 1;
    END IF;
    IF v_shop IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Specify p_shop_id when no shop exists for user';
    END IF;
  END IF;

  INSERT INTO public.profiles (id, shop_id, email, first_name, last_name, is_active)
  VALUES (p_user_id, v_shop, coalesce(v_email, ''), v_first, v_last, true)
  ON CONFLICT (id) DO UPDATE
    SET shop_id = EXCLUDED.shop_id,
        is_active = true;

  INSERT INTO public.user_roles (user_id, shop_id, role)
  VALUES (p_user_id, v_shop, 'app_manager')
  ON CONFLICT (user_id) DO UPDATE
    SET shop_id = EXCLUDED.shop_id,
        role = 'app_manager';
END
$$;
REVOKE ALL ON FUNCTION public.grant_app_manager(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_app_manager(uuid, uuid) TO service_role;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.manage_branch(p_name text DEFAULT NULL, p_shop uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s uuid := require_permission('staff.manage');
  branch uuid;
  tenant uuid;
BEGIN
  PERFORM 1 FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF p_shop IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM branch_access WHERE user_id = auth.uid() AND shop_id = p_shop) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    branch := p_shop;
  ELSE
    IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 2 AND 100 THEN
      RAISE EXCEPTION 'VALIDATION_FAILED';
    END IF;
    SELECT tenant_id INTO tenant FROM shops WHERE id = s;
    INSERT INTO shops(tenant_id, name, subdomain, timezone, country_code, currency_code, locale, distance_unit)
    SELECT tenant, btrim(p_name), 'branch-' || replace(gen_random_uuid()::text, '-', ''), timezone, country_code, currency_code, locale, distance_unit
    FROM shops WHERE id = s RETURNING id INTO branch;
    PERFORM seed_shop(branch, false);
    INSERT INTO branch_access(shop_id, user_id) VALUES(s, auth.uid()), (branch, auth.uid()) ON CONFLICT DO NOTHING;
  END IF;
  IF EXISTS(SELECT 1 FROM labor_entries WHERE user_id = auth.uid() AND stopped_at IS NULL) THEN
    RAISE EXCEPTION 'LABOR_RUNNING' USING DETAIL = 'Stop your labor clock before switching branches';
  END IF;
  UPDATE profiles SET shop_id = branch WHERE id = auth.uid();
  UPDATE user_roles
  SET shop_id = branch,
      role = CASE WHEN role = 'app_manager' THEN 'app_manager'::public.app_role ELSE 'mso_admin'::public.app_role END
  WHERE user_id = auth.uid();
  INSERT INTO audit_events(shop_id, user_id, event_type, payload)
  VALUES(branch, auth.uid(), 'BRANCH_SELECTED', jsonb_build_object('fromShop', s));
  RETURN branch;
END $$;

--> statement-breakpoint

-- Preserve full 0022 operations_action behavior while protecting app_manager from staff_role changes.
CREATE OR REPLACE FUNCTION public.operations_action(p_action text,p_order uuid DEFAULT NULL,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
#variable_conflict use_column
<<workflow>>
DECLARE s uuid:=require_permission('board.view'); o repair_orders%ROWTYPE; d dvi_inspections%ROWTYPE;
 t work_tasks%ROWTYPE; r part_requests%ROWTYPE; a appointments%ROWTYPE; inv invoices%ROWTYPE;
 id uuid; result jsonb:='{}'; row_item jsonb; subtotal bigint:=0; amount bigint; balance bigint; net bigint; state text; target uuid; promised timestamptz; issue_currency text; linked_customer uuid; linked_vehicle uuid;
BEGIN
 IF p_order IS NOT NULL THEN
 SELECT * INTO o FROM repair_orders WHERE id=p_order AND shop_id=s FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF o.is_archived AND p_action NOT IN ('followup','followup_done','reply','invoice','payment','refund','invoice_void','clock_stop','customer_email') THEN RAISE EXCEPTION 'ORDER_ARCHIVED'; END IF;
 IF p_action IN ('task','clock_start','qc') AND EXISTS(SELECT 1 FROM status_pipelines WHERE id=o.current_status_id AND is_terminal) THEN RAISE EXCEPTION 'REOPEN_NOT_ALLOWED' USING DETAIL='Ask an owner to reopen this completed order before recording more repair work'; END IF;
 END IF;
 IF p_action IN ('submit_inspection','review_inspection') THEN
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM require_permission(CASE WHEN p_action='submit_inspection' THEN 'dvi.edit' ELSE 'dvi.send' END);
 SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=o.id ORDER BY version DESC LIMIT 1 FOR UPDATE;
 IF d.id IS NULL OR d.sent_at IS NOT NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Use the latest draft inspection'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id) THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Record findings before submitting'; END IF;
 IF p_action='submit_inspection' THEN
 UPDATE dvi_inspections SET submitted_at=now(),reviewed_at=NULL,reviewed_by=NULL WHERE id=d.id;
 ELSE
 IF d.submitted_at IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Technician must submit the inspection first'; END IF;
 UPDATE dvi_inspections SET reviewed_at=now(),reviewed_by=auth.uid() WHERE id=d.id;
 END IF;
 ELSIF p_action='task' THEN
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM require_permission('dvi.edit');
 IF NOT has_permission('ro.assign_bay') AND o.assigned_technician_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO t FROM work_tasks WHERE id=(p_data->>'id')::uuid AND repair_order_id=o.id FOR UPDATE;
 state:=p_data->>'state';
 IF t.id IS NULL OR t.state='superseded' OR state NOT IN ('working','blocked','done','pending') OR state IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 IF state='blocked' AND length(btrim(coalesce(p_data->>'note',''))) < 3 THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Explain the blocker'; END IF;
 SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=o.id ORDER BY version DESC LIMIT 1;
 IF d.customer_authorized_at IS NULL OR d.advisor_acknowledged_at IS NULL OR NOT EXISTS(SELECT 1 FROM dvi_items WHERE id=t.dvi_item_id AND dvi_id=d.id AND customer_approved=true) THEN
 RAISE EXCEPTION 'WORK_NOT_AUTHORIZED' USING DETAIL='Only approved work in the latest acknowledged estimate can be performed'; END IF;
 UPDATE work_tasks SET state=workflow.state,blocker=nullif(p_data->>'note',''),updated_at=now(),
 completed_at=CASE WHEN workflow.state='done' THEN now() END,completed_by=CASE WHEN workflow.state='done' THEN auth.uid() END WHERE work_tasks.id=t.id;
 UPDATE repair_orders SET qc_status='pending',row_version=row_version+1 WHERE repair_orders.id=o.id;
 ELSIF p_action IN ('clock_start','clock_stop') THEN
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM require_permission('dvi.edit');
 IF p_action='clock_start' THEN
 IF NOT has_permission('ro.assign_bay') AND o.assigned_technician_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=o.id ORDER BY version DESC LIMIT 1;
 IF d.customer_authorized_at IS NULL OR d.advisor_acknowledged_at IS NULL OR NOT EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id AND customer_approved=true) THEN RAISE EXCEPTION 'WORK_NOT_AUTHORIZED'; END IF;
 INSERT INTO labor_entries(shop_id,repair_order_id,user_id) VALUES(s,o.id,auth.uid());
 ELSE UPDATE labor_entries SET stopped_at=now(),note=left(p_data->>'note',1000) WHERE repair_order_id=o.id AND user_id=auth.uid() AND stopped_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF; END IF;
 ELSIF p_action IN ('part_create','part_update') THEN
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM require_permission(CASE WHEN p_action='part_create' THEN 'ro.transition' ELSE 'parts.manage' END);
 target:=nullif(p_data->>'vendorId','')::uuid;
 IF target IS NOT NULL AND NOT EXISTS(SELECT 1 FROM parts_vendors WHERE parts_vendors.id=target AND shop_id=s AND is_active) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p_action='part_create' THEN
 INSERT INTO part_requests(shop_id,repair_order_id,title,sku,quantity,vendor_id,note)
 VALUES(s,o.id,btrim(p_data->>'title'),left(p_data->>'sku',100),coalesce((p_data->>'quantity')::numeric,1),target,left(p_data->>'note',1000));
 ELSE
 SELECT * INTO r FROM part_requests WHERE part_requests.id=(p_data->>'id')::uuid AND repair_order_id=o.id FOR UPDATE;
 IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 state:=p_data->>'state';
 IF state IS NULL OR NOT ((r.state='requested' AND state IN ('ordered','cancelled')) OR (r.state IN ('ordered','backordered') AND state IN ('received','backordered','cancelled')) OR (r.state='received' AND state='returned')) THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Invalid parts handoff'; END IF;
 IF state IN ('ordered','backordered') AND coalesce(target,r.vendor_id) IS NULL THEN RAISE EXCEPTION 'PARTS_VENDOR_REQUIRED'; END IF;
 UPDATE part_requests SET state=workflow.state,vendor_id=coalesce(target,r.vendor_id),eta=nullif(p_data->>'eta','')::timestamptz,
 unit_cost_cents=coalesce((p_data->>'unitCostCents')::bigint,r.unit_cost_cents),note=left(p_data->>'note',1000),updated_at=now() WHERE part_requests.id=r.id;
 END IF;
 ELSIF p_action='stock_adjust' THEN
 PERFORM require_permission('parts.manage');
 PERFORM 1 FROM shops WHERE shops.id=s FOR UPDATE;
 INSERT INTO stock_movements(shop_id,sku,title,quantity,reason) VALUES(s,btrim(p_data->>'sku'),btrim(p_data->>'title'),(p_data->>'quantity')::numeric,btrim(p_data->>'note'));
 ELSIF p_action='vendor' THEN
 PERFORM require_permission('parts.manage');
 INSERT INTO parts_vendors(shop_id,name,phone) VALUES(s,btrim(p_data->>'name'),left(p_data->>'phone',30));
 ELSIF p_action IN ('followup','followup_done') THEN
 PERFORM require_permission('messages.send');
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p_action='followup' THEN
 INSERT INTO followups(shop_id,repair_order_id,title,kind,due_at,note) VALUES(s,o.id,btrim(p_data->>'title'),p_data->>'kind',(p_data->>'dueAt')::timestamptz,left(p_data->>'note',1000));
 ELSE UPDATE followups SET completed_at=now() WHERE followups.id=(p_data->>'id')::uuid AND repair_order_id=o.id AND completed_at IS NULL; END IF;
 ELSIF p_action='customer_email' THEN
 PERFORM require_permission('ro.create');
 IF p_order IS NULL OR length(coalesce(p_data->>'email',''))>255 OR (coalesce(p_data->>'email','')<>'' AND p_data->>'email' !~* '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Enter a valid customer email'; END IF;
 UPDATE customers SET email=nullif(lower(btrim(p_data->>'email')),'') WHERE customers.id=o.customer_id AND shop_id=s AND email IS NOT DISTINCT FROM nullif(p_data->>'expectedEmail','');
 IF NOT FOUND THEN RAISE EXCEPTION 'STALE_VERSION' USING DETAIL='Customer details changed. Reload before saving'; END IF;
 ELSIF p_action='reply' THEN
 PERFORM require_permission('messages.send');
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 INSERT INTO service_conversations(shop_id,repair_order_id,direction,body) VALUES(s,o.id,'shop',btrim(p_data->>'body'));
 ELSIF p_action='qc' THEN
 PERFORM require_permission('qc.signoff');
 IF p_order IS NULL OR length(btrim(coalesce(p_data->>'note',''))) NOT BETWEEN 3 AND 1000 OR jsonb_typeof(p_data->'passed') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Describe the QC checks or failure'; END IF;
 IF NOT coalesce((p_data->>'roadTest')::boolean,false) OR NOT coalesce((p_data->>'repairCheck')::boolean,false) THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Complete the road test and repair verification'; END IF;
 UPDATE repair_orders SET qc_status=CASE WHEN (p_data->>'passed')::boolean THEN 'passed' ELSE 'failed' END,row_version=row_version+1 WHERE repair_orders.id=o.id;
 ELSIF p_action IN ('appointment','appointment_state') THEN
 PERFORM require_permission('ro.create');
 PERFORM 1 FROM shops WHERE shops.id=s FOR UPDATE;
 id:=nullif(p_data->>'id','')::uuid;
 IF p_action='appointment_state' THEN
 state:=p_data->>'state';
 IF state IS NULL OR state NOT IN ('arrived','cancelled','no_show','completed') THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 SELECT * INTO a FROM appointments WHERE appointments.id=workflow.id AND shop_id=s
   AND appointments.state IN ('booked','arrived') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF a.kind='service' AND a.repair_order_id IS NULL THEN
   IF state='completed' OR (a.state='arrived' AND state='no_show') THEN
     RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Check in the vehicle or close the arrival without service.';
   END IF;
   IF a.state='arrived' AND state='cancelled' AND length(btrim(coalesce(p_data->>'reason',''))) NOT BETWEEN 3 AND 1000 THEN
     RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Enter a reason to close this arrival without service.';
   END IF;
 END IF;
 UPDATE appointments SET state=workflow.state,
   note=CASE WHEN a.kind='service' AND a.state='arrived' AND a.repair_order_id IS NULL AND workflow.state='cancelled'
     THEN concat_ws(E'\n', nullif(a.note,''), 'Closed without service: ' || btrim(p_data->>'reason'))
     ELSE a.note END
   WHERE appointments.id=a.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 ELSE
 IF id IS NOT NULL THEN
 SELECT * INTO a FROM appointments WHERE appointments.id=workflow.id AND shop_id=s FOR UPDATE;
 IF a.id IS NULL OR a.state<>'booked' THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 END IF;
 promised:=CASE WHEN p_data ? 'promisedPickupAt' THEN nullif(p_data->>'promisedPickupAt','')::timestamptz ELSE a.promised_pickup_at END;
 IF promised IS NOT NULL AND (coalesce(a.kind,p_data->>'kind') IS DISTINCT FROM 'service'
    OR promised<(p_data->>'endsAt')::timestamptz OR promised>(p_data->>'startsAt')::timestamptz+interval '90 days') THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Choose a promised pickup after the appointment slot and within 90 days';
 END IF;
 target:=nullif(p_data->>'bayId','')::uuid;
 IF target IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bays WHERE bays.id=target AND shop_id=s) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p_data->>'kind'='collection' AND o.id IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Collection needs a repair order'; END IF;
 IF (p_data->>'startsAt')::timestamptz<=now() OR (p_data->>'endsAt')::timestamptz<=(p_data->>'startsAt')::timestamptz THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Choose a future time and a later end time'; END IF;
 IF EXISTS(SELECT 1 FROM appointments WHERE shop_id=s AND appointments.state='booked' AND appointments.id IS DISTINCT FROM workflow.id
 AND starts_at<(p_data->>'endsAt')::timestamptz AND ends_at>(p_data->>'startsAt')::timestamptz AND target IS NOT NULL AND bay_id=target)
 OR (SELECT count(*) FROM appointments WHERE shop_id=s AND appointments.state='booked' AND appointments.id IS DISTINCT FROM workflow.id
 AND starts_at<(p_data->>'endsAt')::timestamptz AND ends_at>(p_data->>'startsAt')::timestamptz)>=coalesce((SELECT (feature_flags->>'appointment_capacity')::int FROM shops WHERE shops.id=s),4) THEN
 RAISE EXCEPTION 'SLOT_FULL' USING DETAIL='This time is at capacity or the bay is already booked'; END IF;
 IF id IS NULL THEN
 linked_customer:=nullif(p_data->>'customerId','')::uuid;
 linked_vehicle:=nullif(p_data->>'vehicleId','')::uuid;
 IF linked_customer IS NOT NULL AND NOT EXISTS(SELECT 1 FROM customers c WHERE c.id=linked_customer AND c.shop_id=s) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF linked_vehicle IS NOT NULL AND NOT EXISTS(SELECT 1 FROM vehicles v WHERE v.id=linked_vehicle AND v.shop_id=s AND v.customer_id=linked_customer) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF o.id IS NOT NULL AND ((linked_customer IS NOT NULL AND linked_customer<>o.customer_id) OR (linked_vehicle IS NOT NULL AND linked_vehicle<>o.vehicle_id)) THEN
 RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Select the order for this customer and vehicle'; END IF;
 INSERT INTO appointments(shop_id,repair_order_id,customer_id,vehicle_id,title,phone,kind,starts_at,ends_at,promised_pickup_at,bay_id,note)
 VALUES(s,o.id,linked_customer,linked_vehicle,btrim(p_data->>'title'),p_data->>'phone',p_data->>'kind',(p_data->>'startsAt')::timestamptz,(p_data->>'endsAt')::timestamptz,promised,target,left(p_data->>'note',1000));
 ELSE UPDATE appointments SET starts_at=(p_data->>'startsAt')::timestamptz,ends_at=(p_data->>'endsAt')::timestamptz,promised_pickup_at=CASE WHEN p_data ? 'promisedPickupAt' THEN promised ELSE a.promised_pickup_at END,bay_id=target WHERE appointments.id=workflow.id; END IF;
 END IF;
 ELSIF p_action='invoice' THEN
 PERFORM require_permission('reports.shop');
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF jsonb_typeof(p_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 FOR row_item IN SELECT * FROM jsonb_array_elements(p_data->'lines') LOOP
 IF length(btrim(coalesce(row_item->>'description',''))) NOT BETWEEN 1 AND 200 OR (row_item->>'quantity')::int NOT BETWEEN 1 AND 10000 OR (row_item->>'unitCents')::bigint NOT BETWEEN 0 AND 999999999 THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 IF row_item->>'quantity' IS NULL OR row_item->>'unitCents' IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 subtotal:=subtotal+(row_item->>'quantity')::int*(row_item->>'unitCents')::bigint;
 END LOOP;
 IF length(btrim(coalesce(p_data->>'number',''))) NOT BETWEEN 1 AND 100 OR length(btrim(coalesce(p_data->>'note',''))) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 IF EXISTS(SELECT 1 FROM invoices WHERE repair_order_id=o.id AND invoices.state='issued') THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Void the existing invoice before issuing a replacement'; END IF;
 SELECT coalesce(o.totals_currency,(SELECT currency_code FROM dvi_inspections WHERE repair_order_id=o.id AND sent_at IS NOT NULL ORDER BY version DESC LIMIT 1),shops.currency_code) INTO issue_currency FROM shops WHERE shops.id=s FOR SHARE;
 IF issue_currency IS NULL THEN RAISE EXCEPTION 'SHOP_SETUP_REQUIRED'; END IF;
 IF p_data ? 'expectedCurrency' AND p_data->>'expectedCurrency' IS DISTINCT FROM issue_currency THEN
   RAISE EXCEPTION 'STALE_VERSION' USING DETAIL='Invoice currency changed. Refresh and review the new total.';
 END IF;
 INSERT INTO invoices(shop_id,repair_order_id,number,currency,lines,subtotal_cents,tax_cents,total_cents,note)
 SELECT s,o.id,p_data->>'number',issue_currency,p_data->'lines',subtotal,coalesce((p_data->>'taxCents')::bigint,0),subtotal+coalesce((p_data->>'taxCents')::bigint,0),p_data->>'note' FROM shops WHERE shops.id=s RETURNING invoices.id INTO id;
 UPDATE repair_orders SET invoice_number=p_data->>'number',invoiced_total_cents=subtotal+coalesce((p_data->>'taxCents')::bigint,0),totals_currency=(SELECT currency FROM invoices WHERE invoices.id=workflow.id),totals_updated_at=now(),row_version=row_version+1 WHERE repair_orders.id=o.id;
 ELSIF p_action IN ('payment','refund','invoice_void') THEN
 PERFORM require_permission('reports.shop');
 SELECT * INTO inv FROM invoices WHERE invoices.id=(p_data->>'invoiceId')::uuid AND shop_id=s FOR UPDATE;
 IF inv.id IS NULL OR (p_order IS NOT NULL AND inv.repair_order_id<>p_order) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p_action<>'invoice_void' AND EXISTS(SELECT 1 FROM payment_records WHERE request_id=(p_data->>'requestId')::uuid AND invoice_id=inv.id AND kind=p_action AND amount_cents=(p_data->>'amountCents')::bigint AND method=p_data->>'method' AND reference=p_data->>'reference') THEN RETURN '{}'; END IF;
 SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_cents ELSE -amount_cents END),0) INTO net FROM payment_records WHERE invoice_id=inv.id;
 IF p_action='invoice_void' THEN
 IF inv.state<>'issued' OR net<>0 THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Refund recorded payments before voiding'; END IF;
 UPDATE invoices SET state='void' WHERE invoices.id=inv.id;
 UPDATE repair_orders SET invoiced_total_cents=NULL,invoice_number=NULL,totals_updated_at=now(),row_version=row_version+1 WHERE repair_orders.id=inv.repair_order_id;
 ELSE
 amount:=(p_data->>'amountCents')::bigint;
 IF inv.state<>'issued' OR amount IS NULL OR amount<=0 OR (p_action='payment' AND amount>inv.total_cents-net) OR (p_action='refund' AND amount>net) THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Payment exceeds balance, refund exceeds collected amount, or invoice is void'; END IF;
 INSERT INTO payment_records(shop_id,invoice_id,kind,amount_cents,method,reference,request_id,recorded_by) VALUES(s,inv.id,p_action,amount,p_data->>'method',p_data->>'reference',(p_data->>'requestId')::uuid,auth.uid());
 END IF;
 ELSIF p_action='staff_role' THEN
 PERFORM require_permission('staff.manage'); target:=(p_data->>'userId')::uuid;
 IF target=auth.uid() OR p_data->>'role' NOT IN ('owner','advisor','technician','parts_specialist') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF EXISTS(SELECT 1 FROM branch_access WHERE user_id=target) THEN RAISE EXCEPTION 'FORBIDDEN' USING DETAIL='Branch operators retain their organization role'; END IF;
 IF EXISTS(SELECT 1 FROM user_roles WHERE user_id=target AND role='app_manager') THEN RAISE EXCEPTION 'FORBIDDEN' USING DETAIL='Application managers cannot be modified here'; END IF;
 UPDATE user_roles SET role=(p_data->>'role')::app_role WHERE user_id=target AND shop_id=s;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 ELSIF p_action='invite_cancel' THEN
 PERFORM require_permission('staff.manage'); DELETE FROM staff_invites WHERE staff_invites.id=(p_data->>'id')::uuid AND shop_id=s;
 ELSE RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Unknown operation';
 END IF;
 INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload) VALUES(s,o.id,auth.uid(),'WORKFLOW_'||upper(p_action),p_data-'requestId');
 RETURN result;
END $$;

--> statement-breakpoint

-- Visibility & privilege fixes:
-- 1. Restrict followups & service_conversations SELECT to messaging-authorized roles.
DROP POLICY IF EXISTS shop_read ON public.followups;
CREATE POLICY shop_read ON public.followups
  FOR SELECT TO authenticated
  USING (
    shop_id = (SELECT public.current_shop_id())
    AND (public.has_permission('messages.view') OR public.has_permission('messages.send'))
  );

DROP POLICY IF EXISTS shop_read ON public.service_conversations;
CREATE POLICY shop_read ON public.service_conversations
  FOR SELECT TO authenticated
  USING (
    shop_id = (SELECT public.current_shop_id())
    AND (public.has_permission('messages.view') OR public.has_permission('messages.send'))
  );

--> statement-breakpoint

-- 2. Restrict post_service_update to messages.send (instead of ro.transition).
CREATE OR REPLACE FUNCTION public.post_service_update(p_order uuid, p_message text, p_kind text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_shop uuid := require_permission('messages.send');
BEGIN
  PERFORM 1 FROM repair_orders WHERE id = p_order AND shop_id = v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  INSERT INTO service_updates(shop_id, repair_order_id, message, kind, author_id)
  VALUES(v_shop, p_order, btrim(p_message), p_kind, auth.uid());
END $$;

--> statement-breakpoint

-- 3. Restrict assign_advisor to ro.assign_bay (instead of ro.transition).
CREATE OR REPLACE FUNCTION public.assign_advisor(p_order uuid, p_advisor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_shop uuid := require_permission('ro.assign_bay');
BEGIN
  IF p_advisor IS NOT NULL THEN
    PERFORM 1 FROM profiles WHERE id = p_advisor AND shop_id = v_shop AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Advisor not found'; END IF;
  END IF;
  UPDATE repair_orders SET service_advisor_id = p_advisor, row_version = row_version + 1
  WHERE id = p_order AND shop_id = v_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Repair order not found'; END IF;
  INSERT INTO audit_events(shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (v_shop, p_order, auth.uid(), 'ADVISOR_ASSIGNED', jsonb_build_object('advisorId', p_advisor));
END $$;

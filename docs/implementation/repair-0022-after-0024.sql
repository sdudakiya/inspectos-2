-- One-time recovery for 0022 skipped before 0023 and 0024. Run the entire file.
-- One atomic statement. Never replaces the newer 0024 save and publish functions.
DO $repair$
DECLARE outdated text[]; unknown_defs text[]; invalid_col text;
BEGIN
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
SELECT array_agg(name) FILTER (WHERE actual=old_hash),
 array_agg(name) FILTER (WHERE actual IS NULL OR actual NOT IN (old_hash,target_hash))
 INTO outdated, unknown_defs FROM checked;
IF unknown_defs IS NOT NULL THEN
 RAISE EXCEPTION 'Stopped. Run diagnose-0022.sql and review these functions: %',unknown_defs;
END IF;
IF to_regprocedure('public.guard_archived_inspection()') IS NULL THEN
 RAISE EXCEPTION 'Stopped. This recovery requires 0024.';
END IF;
ALTER TABLE public.appointments
 ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers(id),
 ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id);
SELECT x.col INTO invalid_col FROM (VALUES ('customer_id','public.customers'::regclass),('vehicle_id','public.vehicles'::regclass)) x(col,ref)
WHERE NOT EXISTS (
 SELECT FROM pg_constraint c JOIN pg_attribute att ON att.attrelid=c.conrelid AND c.conkey=ARRAY[att.attnum]
 JOIN pg_attribute dest ON dest.attrelid=c.confrelid AND c.confkey=ARRAY[dest.attnum]
 WHERE c.contype='f' AND c.conrelid='public.appointments'::regclass AND c.confrelid=x.ref
 AND c.convalidated AND att.attname=x.col AND att.atttypid='uuid'::regtype AND dest.attname='id'
);
IF invalid_col IS NOT NULL THEN RAISE EXCEPTION 'Unexpected appointments column or foreign key: %',invalid_col; END IF;
IF 'seed_shop'=ANY(outdated) THEN
UPDATE public.status_pipelines SET requires_dvi_complete=false
 WHERE status_code='DVI_INSPECTION' AND step_order=3 AND requires_dvi_complete
 AND label='Digital Inspection (DVI)' AND NOT is_terminal;
END IF;
IF 'transition_order'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.transition_order(
  p_order uuid, p_status uuid, p_expected_version int DEFAULT NULL, p_eta_minutes int DEFAULT NULL,
  p_parts_vendor uuid DEFAULT NULL, p_qc_signoff boolean DEFAULT false, p_notes text DEFAULT NULL,
  p_technician uuid DEFAULT NULL, p_bay uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := require_permission('ro.transition');
  o repair_orders%ROWTYPE; cur status_pipelines%ROWTYPE; tgt status_pipelines%ROWTYPE;
  v_flags jsonb; v_elapsed int; v_eta timestamptz; v_dvi text; v_vendor uuid;
  v_tech uuid; v_bay uuid; v_occ text;
BEGIN
  SELECT * INTO o FROM repair_orders WHERE id = p_order AND shop_id = v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Repair order not found'; END IF;
  SELECT * INTO tgt FROM status_pipelines WHERE id = p_status AND shop_id = v_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Target status not found'; END IF;
  SELECT * INTO cur FROM status_pipelines WHERE id = o.current_status_id;
  SELECT feature_flags INTO v_flags FROM shops WHERE id = v_shop;

  IF o.is_archived THEN RAISE EXCEPTION 'ORDER_ARCHIVED' USING DETAIL = 'Repair order is archived'; END IF;
  IF p_expected_version IS NOT NULL AND p_expected_version <> o.row_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'Order was modified by another user', HINT = jsonb_build_object('currentVersion', o.row_version)::text;
  END IF;
  IF tgt.id = o.current_status_id THEN RAISE EXCEPTION 'ALREADY_IN_STATUS' USING DETAIL = 'Order is already in this status'; END IF;
  IF cur.is_terminal AND NOT has_permission('ro.reopen') THEN RAISE EXCEPTION 'REOPEN_NOT_ALLOWED' USING DETAIL = 'Closed repair orders cannot be reopened'; END IF;
  IF cur.is_terminal AND NOT tgt.is_terminal THEN
    PERFORM require_vehicle_available(v_shop, o.vehicle_id, o.id);
  END IF;
  v_elapsed := floor(extract(epoch FROM (now() - o.status_updated_at)));
  IF tgt.cooldown_seconds > 0 AND v_elapsed >= 0 AND v_elapsed < tgt.cooldown_seconds THEN
    RAISE EXCEPTION 'COOLDOWN_ACTIVE' USING DETAIL = 'Cooldown active', HINT = jsonb_build_object('retryAfterSeconds', tgt.cooldown_seconds - v_elapsed)::text;
  END IF;
  IF p_parts_vendor IS NOT NULL THEN
    PERFORM 1 FROM parts_vendors WHERE id = p_parts_vendor AND shop_id = v_shop;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Parts vendor not found'; END IF;
  END IF;
  IF tgt.requires_parts_vendor AND o.parts_vendor_id IS NULL AND p_parts_vendor IS NULL THEN
    RAISE EXCEPTION 'PARTS_VENDOR_REQUIRED' USING DETAIL = 'Parts vendor required for this status';
  END IF;

  -- Leaving the inspection step forward requires the inspection to have been sent to the customer.
  IF cur.status_code = 'DVI_INSPECTION' AND tgt.step_order > cur.step_order
     AND NOT EXISTS (SELECT 1 FROM dvi_inspections d WHERE d.repair_order_id = o.id
       AND d.version = (SELECT max(version) FROM dvi_inspections WHERE repair_order_id=o.id)
       AND (d.share_opened_at IS NOT NULL OR d.customer_viewed_at IS NOT NULL OR d.customer_authorized_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'DVI_NOT_SENT' USING DETAIL = 'Share the published inspection with the customer before moving on';
  END IF;
  IF coalesce((v_flags->>'require_dvi')::boolean, false) AND tgt.requires_dvi_complete AND o.dvi_status <> 'approved' THEN
    RAISE EXCEPTION 'DVI_REQUIRED' USING DETAIL = 'Digital vehicle inspection must be approved before entering this status';
  END IF;
  IF p_qc_signoff AND NOT (tgt.is_terminal AND tgt.requires_qc_signoff) THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='QC signoff requires a QC-gated completion status';
  END IF;
  IF p_qc_signoff AND NOT has_permission('qc.signoff') THEN RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'You cannot sign off quality control'; END IF;
  IF tgt.requires_qc_signoff AND tgt.is_terminal AND NOT (o.qc_status = 'passed' OR p_qc_signoff) THEN
    RAISE EXCEPTION 'QC_SIGNOFF_REQUIRED' USING DETAIL = 'Quality control sign-off required to complete this order';
  END IF;

  -- Technician and bay assignment (asked for when starting labor).
  v_tech := o.assigned_technician_id;
  v_bay := CASE WHEN NOT cur.is_terminal AND NOT tgt.is_terminal THEN o.bay_id END;
  IF p_technician IS NOT NULL OR p_bay IS NOT NULL THEN
    IF NOT has_permission('ro.assign_bay') THEN RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'You cannot assign technicians or bays'; END IF;
  END IF;
  IF p_technician IS NOT NULL THEN
    PERFORM 1 FROM profiles WHERE id = p_technician AND shop_id = v_shop AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Technician not found'; END IF;
    v_tech := p_technician;
  END IF;
  IF p_bay IS NOT NULL AND NOT tgt.is_terminal THEN
    PERFORM 1 FROM bays WHERE id = p_bay AND shop_id = v_shop FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Bay not found'; END IF;
    SELECT ro.ro_number INTO v_occ FROM repair_orders ro JOIN status_pipelines s ON s.id = ro.current_status_id
      WHERE ro.shop_id = v_shop AND ro.bay_id = p_bay AND ro.id <> o.id AND NOT ro.is_archived AND NOT s.is_terminal LIMIT 1;
    IF v_occ IS NOT NULL THEN RAISE EXCEPTION 'BAY_OCCUPIED' USING DETAIL = 'This bay is already occupied by RO #' || v_occ; END IF;
    v_bay := p_bay;
  END IF;
  IF tgt.status_code = 'IN_LABOR' AND v_tech IS NULL THEN
    RAISE EXCEPTION 'TECHNICIAN_REQUIRED' USING DETAIL = 'Assign a technician before starting work';
  END IF;

  v_eta := o.eta_due_at;
  IF coalesce(p_eta_minutes, 0) > 0 THEN v_eta := now() + make_interval(mins => p_eta_minutes);
  END IF;
  v_vendor := coalesce(p_parts_vendor, o.parts_vendor_id);
  v_dvi := o.dvi_status;
  IF v_dvi = 'not_started' AND (tgt.status_code IN ('CHECKED_IN','DVI_INSPECTION') OR (cur.status_code = 'APPT' AND tgt.status_code <> 'APPT')) THEN
    v_dvi := 'in_progress';
  END IF;

  UPDATE repair_orders SET current_status_id = tgt.id, status_updated_at = now(), eta_due_at = v_eta,
    parts_vendor_id = v_vendor, qc_status = CASE WHEN p_qc_signoff THEN 'passed' ELSE qc_status END,
    dvi_status = v_dvi, assigned_technician_id = v_tech, bay_id = v_bay, row_version = row_version + 1
  WHERE id = o.id;

  INSERT INTO audit_events (shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (v_shop, o.id, auth.uid(), 'STATUS_TRANSITION', jsonb_build_object('fromStatusId', o.current_status_id, 'toStatusId', tgt.id,
    'durationSeconds', greatest(v_elapsed, 0), 'notes', p_notes, 'partsVendorId', v_vendor,
    'technicianId', v_tech, 'bayId', v_bay));

  RETURN jsonb_build_object('orderId', o.id, 'statusCode', tgt.status_code, 'isTerminal', tgt.is_terminal,
    'version', o.row_version + 1, 'customerId', o.customer_id);
END $$;
$definition$;
END IF;
IF 'portal_authorize'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.portal_authorize(
  p_token text,
  p_decisions jsonb,
  p_signature_key text,
  p_ip text,
  p_ua text,
  p_consent text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  d public.dvi_inspections%ROWTYPE;
  v_id uuid := public.portal_resolve(p_token);
  dec jsonb;
  v_cents bigint := 0;
  v_declined int := 0;
  v_cost numeric;
  v_expected int;
  v_unique int;
  v_signature bytea;
BEGIN
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'PORTAL_LINK_INVALID' USING DETAIL = 'This link is not valid or has expired';
  END IF;

  PERFORM 1 FROM public.repair_orders WHERE id = public.portal_order(p_token) FOR UPDATE;
  IF EXISTS (SELECT 1 FROM repair_orders r JOIN status_pipelines sp ON sp.id=r.current_status_id
    WHERE r.id=public.portal_order(p_token) AND (r.is_archived OR sp.is_terminal)) THEN
    RAISE EXCEPTION 'ORDER_CLOSED' USING DETAIL='This order is closed. Ask the shop to reopen it before approval.';
  END IF;
  SELECT * INTO d FROM public.dvi_inspections WHERE id = v_id FOR UPDATE;
  IF public.portal_resolve(p_token) IS DISTINCT FROM d.id THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'A newer estimate is available. Review it before approving.';
  END IF;
  IF EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=d.repair_order_id AND version>d.version) THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'The shop is preparing a revised estimate. Please wait for the new version.';
  END IF;
  IF d.customer_authorized_at IS NOT NULL THEN
    RAISE EXCEPTION 'PORTAL_ALREADY_AUTHORIZED' USING DETAIL = 'This inspection has already been authorized';
  END IF;

  -- Consent and signature checks belong to the transaction, including legacy callers.
  IF p_consent IS DISTINCT FROM 'I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.' THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Review and accept the current consent statement';
  END IF;
  IF p_signature_key LIKE 'typed:%' THEN
    IF length(btrim(substr(p_signature_key, 7))) NOT BETWEEN 3 AND 100
      OR length(regexp_replace(substr(p_signature_key, 7), '[[:space:]]', '', 'g')) < 2 THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Enter your full name to sign';
    END IF;
  ELSE
    IF p_signature_key IS NULL OR length(p_signature_key) > 300000
      OR p_signature_key !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'A valid signature is required';
    END IF;
    BEGIN
      v_signature := decode(substr(p_signature_key, 23), 'base64');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'A valid signature is required';
    END;
    IF octet_length(v_signature) NOT BETWEEN 100 AND 200000
      OR encode(substring(v_signature FROM 1 FOR 8), 'hex') <> '89504e470d0a1a0a' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'A valid signature is required';
    END IF;
  END IF;

  IF p_decisions IS NULL OR jsonb_typeof(p_decisions) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Decisions must be an array';
  END IF;

  SELECT count(*)::int INTO v_expected
  FROM public.dvi_items
  WHERE dvi_id = d.id AND condition <> 'green';

  SELECT count(DISTINCT value->>'itemId')::int INTO v_unique
  FROM jsonb_array_elements(p_decisions) AS decision(value);

  IF jsonb_array_length(p_decisions) <> v_expected OR v_unique <> jsonb_array_length(p_decisions) THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Submit exactly one decision for each recommended item';
  END IF;

  IF v_expected = 0 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'There is no recommended work to authorize';
  END IF;

  FOR dec IN SELECT value FROM jsonb_array_elements(p_decisions) AS decision(value) LOOP
    IF jsonb_typeof(dec) IS DISTINCT FROM 'object'
      OR coalesce(dec->>'itemId', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Each decision must identify a finding';
    END IF;
    SELECT coalesce(estimated_cost, 0) INTO v_cost
    FROM public.dvi_items
    WHERE id = (dec->>'itemId')::uuid AND dvi_id = d.id AND condition <> 'green';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Decision refers to an unknown or non-recommended item';
    END IF;

    IF jsonb_typeof(dec->'approved') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Each decision must include an approval choice';
    END IF;

    UPDATE public.dvi_items
    SET customer_approved = (dec->>'approved')::boolean
    WHERE id = (dec->>'itemId')::uuid AND dvi_id = d.id;

    IF (dec->>'approved')::boolean THEN
      v_cents := v_cents + round(v_cost * 100);
    ELSE
      v_declined := v_declined + 1;
    END IF;
  END LOOP;

  UPDATE public.dvi_inspections
  SET customer_authorized_at = now(),
      customer_signature_key = p_signature_key,
      customer_ip_address = left(p_ip, 45),
      customer_user_agent = left(p_ua, 500),
      consent_text = p_consent
  WHERE id = d.id;

  UPDATE public.repair_orders
  SET dvi_status = 'approved', row_version = row_version + 1
  WHERE id = d.repair_order_id;

  INSERT INTO public.audit_events (shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (
    d.shop_id,
    d.repair_order_id,
    NULL,
    'DVI_APPROVED',
    jsonb_build_object('dviId', d.id, 'approvedCents', v_cents, 'declined', v_declined, 'ip', p_ip)
  );

  RETURN jsonb_build_object('approvedTotalCents', v_cents, 'declinedCount', v_declined);
END
$$;
$definition$;
END IF;
IF 'portal_get'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.portal_get(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_order uuid := portal_order(p_token); d dvi_inspections%ROWTYPE; o repair_orders%ROWTYPE;
  v_shop shops%ROWTYPE; v_status status_pipelines%ROWTYPE; v_vehicle text; v_customer text; v_advisor text; v_history jsonb; v_versions jsonb;
BEGIN
  IF v_order IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM repair_orders WHERE id=v_order FOR UPDATE;
  IF portal_order(p_token) IS DISTINCT FROM o.id THEN RETURN NULL; END IF;
  SELECT * INTO d FROM dvi_inspections WHERE id=portal_resolve(p_token) FOR UPDATE;
  IF d.id IS NOT NULL AND d.customer_viewed_at IS NULL THEN
    UPDATE dvi_inspections SET customer_viewed_at=now() WHERE id=d.id;
    INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
      VALUES(o.shop_id,o.id,NULL,'CUSTOMER_VIEWED',jsonb_build_object('dviId',d.id));
  END IF;
  SELECT * INTO v_shop FROM shops WHERE id=o.shop_id;
  SELECT * INTO v_status FROM status_pipelines WHERE id=o.current_status_id;
  SELECT concat_ws(' ',year::text,make,model) INTO v_vehicle FROM vehicles WHERE id=o.vehicle_id;
  SELECT first_name INTO v_customer FROM customers WHERE id=o.customer_id;
  SELECT concat_ws(' ',first_name,last_name) INTO v_advisor FROM profiles WHERE id=o.service_advisor_id;
  -- Deliberate allowlist: internal audit notes, IPs, and staff-only events never leak.
  SELECT coalesce(jsonb_agg(t.event ORDER BY t.at DESC),'[]') INTO v_history FROM (
    SELECT a.created_at AS at,jsonb_build_object('id',a.id,'at',a.created_at,'kind','status','message',s.label) AS event
      FROM audit_events a JOIN status_pipelines s ON s.id::text=a.payload->>'toStatusId' AND s.shop_id=o.shop_id
      WHERE a.repair_order_id=o.id AND a.event_type='STATUS_TRANSITION'
    UNION ALL
    SELECT u.created_at,jsonb_build_object('id',u.id,'at',u.created_at,'kind',u.kind,'message',u.message)
      FROM service_updates u WHERE u.repair_order_id=o.id
  ) t;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',di.id,'version',di.version,'publishedAt',di.sent_at,
    'authorizedAt',di.customer_authorized_at,'acknowledgedAt',di.advisor_acknowledged_at,'revisionNote',di.revision_note,
    'consent',di.consent_text,'currency',di.currency_code,'locale',di.display_locale,'items',portal_items(di.id)) ORDER BY di.version DESC),'[]') INTO v_versions
    FROM dvi_inspections di WHERE di.repair_order_id=o.id AND di.sent_at IS NOT NULL;
  RETURN jsonb_build_object(
    'shop',jsonb_build_object('name',v_shop.name,'phone',v_shop.phone_number,'currency',coalesce(d.currency_code,v_shop.currency_code),'locale',coalesce(d.display_locale,v_shop.locale),'timezone',v_shop.timezone,'distanceUnit',v_shop.distance_unit),
    'customerName',v_customer,'vehicle',v_vehicle,'roNumber',o.ro_number,
    'inspectionId',d.id,'version',d.version,'revisionNote',d.revision_note,'publishedAt',d.sent_at,
    'authorizedAt',d.customer_authorized_at,'acknowledgedAt',d.advisor_acknowledged_at,'consent',d.consent_text,
    'items',portal_items(d.id),'versions',v_versions,
    'status',v_status.label,'statusCode',v_status.status_code,'eta',o.eta_due_at,'isComplete',v_status.is_terminal,'isArchived',o.is_archived,
    'advisor',v_advisor,'updatedAt',greatest(o.updated_at,d.updated_at),
    'timeline',v_history,'checkedInAt',o.created_at,
    'totals',jsonb_build_object('performedCents',o.performed_total_cents,'invoicedCents',o.invoiced_total_cents,'currency',o.totals_currency,'updatedAt',o.totals_updated_at),
    'revisionPending',EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=o.id AND sent_at IS NULL)
  );
END $$;
$definition$;
END IF;
IF 'operations_action'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.operations_action(p_action text,p_order uuid DEFAULT NULL,p_data jsonb DEFAULT '{}') RETURNS jsonb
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
 -- Shop-level serialization prevents concurrent overbooking, including unassigned slots.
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
 UPDATE user_roles SET role=(p_data->>'role')::app_role WHERE user_id=target AND shop_id=s;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 ELSIF p_action='invite_cancel' THEN
 PERFORM require_permission('staff.manage'); DELETE FROM staff_invites WHERE staff_invites.id=(p_data->>'id')::uuid AND shop_id=s;
 ELSE RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Unknown operation';
 END IF;
 INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload) VALUES(s,o.id,auth.uid(),'WORKFLOW_'||upper(p_action),p_data-'requestId');
 RETURN result;
END $$;
$definition$;
END IF;
IF 'seed_shop'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.seed_shop(p_shop uuid, p_with_samples boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_names text[][] := ARRAY[['James','Smith'],['Emily','Johnson'],['Michael','Williams'],['Emma','Brown'],['David','Jones'],['Olivia','Garcia'],['Robert','Miller'],['Sophia','Davis']];
  v_cars text[][] := ARRAY[['2021','Toyota','Camry'],['2019','Honda','Accord'],['2022','Ford','F-150'],['2020','Subaru','Outback'],['2018','BMW','330i'],['2023','Chevrolet','Silverado 1500'],['2019','Mazda','CX-5'],['2022','Hyundai','Tucson']];
  v_concerns text[] := ARRAY['Routine 30k mile maintenance and synthetic oil service','Squealing noise when applying brakes at low speed','Check engine light on, slight hesitation on acceleration','AC blowing warm air intermittently','Coolant leak under front radiator area','Vibration through steering wheel above 60 MPH','Pre-purchase multi-point inspection','Transmission shifting roughly between 2nd and 3rd'];
  v_status_codes text[] := ARRAY['CHECKED_IN','CHECKED_IN','DVI_INSPECTION','WAITING_PARTS','IN_LABOR','IN_LABOR','QUALITY_CONTROL','APPT'];
  v_cust uuid; v_veh uuid; v_status uuid; v_vendor uuid; i int;
BEGIN
  INSERT INTO status_pipelines (shop_id, step_order, status_code, label, color_hex, time_select_mode, default_duration_minutes, cooldown_seconds, requires_parts_vendor, requires_qc_signoff, requires_dvi_complete, is_terminal) VALUES
    (p_shop,1,'APPT','Appointment Booked','#6366f1',1,0,0,false,false,false,false),
    (p_shop,2,'CHECKED_IN','Checked In / Intake','#2563eb',1,0,15,false,false,false,false),
    (p_shop,3,'DVI_INSPECTION','Digital Inspection (DVI)','#0891b2',2,45,15,false,false,false,false),
    (p_shop,4,'WAITING_PARTS','Waiting on Parts','#d97706',2,180,15,true,false,false,false),
    (p_shop,5,'IN_LABOR','In Progress (Active Labor)','#7c3aed',4,0,15,false,false,false,false),
    (p_shop,6,'QUALITY_CONTROL','Quality Control / Road Test','#ea580c',4,30,15,false,true,false,false),
    (p_shop,7,'COMPLETED_READY','Vehicle Ready','#059669',1,0,0,false,true,false,true)
  ON CONFLICT DO NOTHING;
  INSERT INTO bays (shop_id, name, bay_type, display_order) VALUES
    (p_shop,'Bay 1','lift',1),(p_shop,'Bay 2','lift',2),(p_shop,'Bay 3','general',3),(p_shop,'Bay 4','general',4),(p_shop,'Alignment','alignment',5),(p_shop,'Wash','wash',6)
  ON CONFLICT DO NOTHING;
  INSERT INTO parts_vendors (shop_id, name, phone) VALUES
    (p_shop,'NAPA Auto Parts','+15550100001'),(p_shop,'AutoZone Commercial','+15550100002'),(p_shop,'Dealer OEM Parts','+15550100003')
  ON CONFLICT DO NOTHING;
  INSERT INTO dvi_templates (shop_id, title, is_default, categories) VALUES (p_shop, 'Standard Vehicle Health Inspection', true,
    '[{"name":"Brakes & Tires","items":["Front Brake Pads & Rotors","Rear Brake Pads & Rotors","Tire Tread Depth & Wear Pattern"]},
      {"name":"Under Hood & Fluids","items":["Engine Oil Condition & Level","Brake Fluid Moisture Level","Coolant Protection & Level","Battery Health & Terminals"]},
      {"name":"Suspension & Steering","items":["Front Shocks & Struts","Control Arms & Bushings","Tie Rods & Ball Joints"]},
      {"name":"Exterior & Lighting","items":["Headlights & High Beams","Brake & Tail Lights","Wiper Blades & Washer Nozzles"]}]'::jsonb) ON CONFLICT (shop_id) WHERE is_default DO NOTHING;
  INSERT INTO ro_sequences (shop_id, next_value) VALUES (p_shop, 1000) ON CONFLICT DO NOTHING;

  IF p_with_samples THEN
    SELECT id INTO v_vendor FROM parts_vendors WHERE shop_id = p_shop ORDER BY name LIMIT 1;
    FOR i IN 1..8 LOOP
      INSERT INTO customers (shop_id, first_name, last_name, phone_mobile, whatsapp_opt_in, whatsapp_opt_in_at, whatsapp_opt_in_source)
        VALUES (p_shop, v_names[i][1], v_names[i][2], '+1555020' || lpad(i::text, 4, '0'), i % 2 = 0, CASE WHEN i % 2 = 0 THEN now() END, CASE WHEN i % 2 = 0 THEN 'verbal' END)
        RETURNING id INTO v_cust;
      INSERT INTO vehicles (shop_id, customer_id, year, make, model, license_plate)
        VALUES (p_shop, v_cust, v_cars[i][1]::int, v_cars[i][2], v_cars[i][3], 'SHP' || (100 + i))
        RETURNING id INTO v_veh;
      SELECT id INTO v_status FROM status_pipelines WHERE shop_id = p_shop AND status_code = v_status_codes[i];
      UPDATE ro_sequences SET next_value = next_value + 1 WHERE shop_id = p_shop;
      INSERT INTO repair_orders (shop_id, customer_id, vehicle_id, ro_number, concern, current_status_id, status_updated_at, wait_type, parts_vendor_id, dvi_status, eta_due_at)
        VALUES (p_shop, v_cust, v_veh, (999 + i)::text, v_concerns[i], v_status,
          now() - make_interval(mins => 5 + i * 17),
          (ARRAY['waiting','dropoff','shuttle','loaner','dropoff','tow','dropoff','dropoff'])[i],
          CASE WHEN v_status_codes[i] = 'WAITING_PARTS' THEN v_vendor END,
          CASE WHEN v_status_codes[i] IN ('APPT') THEN 'not_started' ELSE 'in_progress' END,
          CASE WHEN i % 3 = 0 THEN now() + make_interval(mins => 30 * i) END);
    END LOOP;
  END IF;
END $$;
$definition$;
END IF;
IF 'portal_collection'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.portal_collection(p_token text,p_start timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE order_id uuid:=portal_order(p_token); o repair_orders%ROWTYPE; shop shops%ROWTYPE; slots jsonb; chosen boolean;
BEGIN
 IF order_id IS NULL THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 SELECT * INTO o FROM repair_orders WHERE id=order_id FOR UPDATE;
 IF portal_order(p_token) IS DISTINCT FROM o.id THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 SELECT * INTO shop FROM shops WHERE id=o.shop_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM status_pipelines WHERE id=o.current_status_id AND is_terminal) THEN
 IF p_start IS NOT NULL THEN RAISE EXCEPTION 'ORDER_NOT_READY'; END IF;
 RETURN jsonb_build_object('slots','[]'::jsonb,'booking',NULL); END IF;
 WITH candidates AS (
 SELECT ((date_trunc('day',now() AT TIME ZONE shop.timezone)+make_interval(days=>day,hours=>hour,mins=>half*30)) AT TIME ZONE shop.timezone) AS start
 FROM generate_series(0,7) day CROSS JOIN generate_series(coalesce((shop.feature_flags->>'opening_hour')::int,9),coalesce((shop.feature_flags->>'closing_hour')::int,18)-1) hour CROSS JOIN generate_series(0,1) half
 ), available AS (
 SELECT start FROM candidates c WHERE start>now()+interval '30 minutes' AND
 (SELECT count(*) FROM appointments a WHERE a.shop_id=shop.id AND a.state='booked' AND a.starts_at<c.start+interval '30 minutes' AND a.ends_at>c.start AND (a.repair_order_id IS DISTINCT FROM o.id OR a.kind<>'collection'))<coalesce((shop.feature_flags->>'appointment_capacity')::int,4)
 ) SELECT coalesce(jsonb_agg(start ORDER BY start),'[]') INTO slots FROM available;
 IF p_start IS NOT NULL THEN
 SELECT EXISTS(SELECT 1 FROM jsonb_array_elements_text(slots) v WHERE v::timestamptz=p_start) INTO chosen;
 IF NOT chosen THEN RAISE EXCEPTION 'SLOT_FULL' USING DETAIL='Choose an available collection slot'; END IF;
 UPDATE appointments SET state='cancelled' WHERE repair_order_id=o.id AND kind='collection' AND state='booked';
 INSERT INTO appointments(shop_id,repair_order_id,title,phone,kind,starts_at,ends_at)
 SELECT o.shop_id,o.id,concat_ws(' ',c.first_name,c.last_name)||' · Collection',c.phone_mobile,'collection',p_start,p_start+interval '30 minutes' FROM customers c WHERE c.id=o.customer_id;
 END IF;
 RETURN jsonb_build_object('slots',slots,'booking',(SELECT starts_at FROM appointments WHERE repair_order_id=o.id AND kind='collection' AND state='booked' ORDER BY created_at DESC LIMIT 1));
END $$;
$definition$;
END IF;
IF 'schedule_estimate_followup'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.schedule_estimate_followup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.sent_at IS NOT NULL AND OLD.sent_at IS NULL THEN
 IF NOT EXISTS (SELECT 1 FROM dvi_items WHERE dvi_id=NEW.id AND condition<>'green') THEN
   UPDATE work_tasks SET state='superseded',updated_at=now() WHERE repair_order_id=NEW.repair_order_id AND state NOT IN ('done','superseded');
   UPDATE followups SET completed_at=now() WHERE repair_order_id=NEW.repair_order_id AND kind='approval' AND completed_at IS NULL;
   INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload) VALUES(NEW.shop_id,NEW.repair_order_id,auth.uid(),'NO_REPAIRS_REQUIRED',jsonb_build_object('dviId',NEW.id));
   RETURN NEW;
 END IF;
 INSERT INTO followups(shop_id,repair_order_id,title,kind,due_at) VALUES(NEW.shop_id,NEW.repair_order_id,'Follow up on estimate version '||NEW.version,'approval',now()+interval '1 day'); END IF;
 IF NEW.customer_authorized_at IS NOT NULL AND OLD.customer_authorized_at IS NULL THEN
 UPDATE followups SET completed_at=now() WHERE repair_order_id=NEW.repair_order_id AND kind='approval' AND completed_at IS NULL;
 IF EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=NEW.id AND customer_approved=false) THEN
 INSERT INTO followups(shop_id,repair_order_id,title,kind,due_at) VALUES(NEW.shop_id,NEW.repair_order_id,'Review declined recommendations from version '||NEW.version,'declined',now()+interval '30 days'); END IF;
 END IF;
 RETURN NEW;
END $$;
$definition$;
END IF;
IF 'consume_api_rate_limit'=ANY(outdated) THEN
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.consume_api_rate_limit(
  p_bucket text,
  p_subject text,
  p_window_seconds integer,
  p_max_requests integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_window timestamptz;
  v_subject_hash text;
  v_count integer;
BEGIN
    IF p_bucket IS NULL OR p_bucket NOT IN ('portal_read', 'portal_authorize', 'whatsapp_webhook', 'portal_workflow','portal_workflow_read')
      OR coalesce(length(p_subject), 0) = 0
      OR p_window_seconds IS NULL OR p_window_seconds < 1 OR p_window_seconds > 86400
      OR p_max_requests IS NULL OR p_max_requests < 1 OR p_max_requests > 10000 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Invalid rate-limit parameters';
  END IF;

  v_window := to_timestamp(
    floor(extract(epoch FROM clock_timestamp()) / p_window_seconds) * p_window_seconds
  );
  v_subject_hash := encode(extensions.digest(p_subject, 'sha256'), 'hex');

  INSERT INTO public.api_rate_limits AS current_limit (bucket, subject_hash, window_started_at, request_count)
  VALUES (p_bucket, v_subject_hash, v_window, 1)
  ON CONFLICT (bucket, subject_hash) DO UPDATE
  SET window_started_at = EXCLUDED.window_started_at,
      request_count = CASE
        WHEN current_limit.window_started_at <> EXCLUDED.window_started_at THEN 1
        ELSE current_limit.request_count + 1
      END
  RETURNING request_count INTO v_count;

  IF random() < 0.02 THEN
    DELETE FROM public.api_rate_limits
    WHERE window_started_at < clock_timestamp() - interval '2 days';
  END IF;

  RETURN v_count <= p_max_requests;
END
$$;
$definition$;
END IF;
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
SELECT array_agg(name) INTO unknown_defs FROM checked WHERE actual IS DISTINCT FROM target_hash;
IF unknown_defs IS NOT NULL THEN RAISE EXCEPTION 'Repair failed: %',unknown_defs; END IF;
-- Roll back every change if the original release verifier still fails.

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
 IF (SELECT count(*) FROM pg_trigger WHERE tgname='archived_inspection_guard'
     AND tgrelid IN ('public.dvi_inspections'::regclass,'public.dvi_items'::regclass,'public.dvi_media'::regclass)
     AND tgfoid='public.guard_archived_inspection()'::regprocedure AND tgenabled IN ('O','A')) <> 3 THEN
   RAISE EXCEPTION 'Missing or disabled archived inspection guard';
 END IF;
 WITH expected(name,arguments,hash) AS (VALUES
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
('manage_branch','p_name text, p_shop uuid','408e07469f65d17264767b6a8853c2f47978c7ba997bf09fe0e86f20a149e519'),
('operations_action','p_action text, p_order uuid, p_data jsonb','c2d270b8ced1a04638c7089f33588f2a3fd4ce7f9c8067ac4136a66701684507'),
('portal_authorize','p_token text, p_decisions jsonb, p_signature_key text, p_ip text, p_ua text, p_consent text','d0a82b7289b0d002f6efb8a8b4dd439741cf7f70ec918ed38136287facc13905'),
('portal_billing','p_token text','bda23bd38dff3405ce591e376b63d92b4ea334ccafacffff92d356de2278fedd'),
('portal_collection','p_token text, p_start timestamp with time zone','29cee087423577d7e47b99bec80a6b2ee1bd989285cec28c05e448885fc64941'),
('portal_conversation','p_token text, p_body text, p_rating integer','57868c1dbab212cf1732927b297c2aef2b0733ea8a8f8e52b399261a35436352'),
('portal_get','p_token text','5c6e3270eafbb526aa040cc099de0aefed0970849e97dde0800134077ea7b66f'),
('record_parts_stock','','90a3b860e538be69cc1e2c78bdca683156691442b1f477b48beac0709e80c6a6'),
('request_replacement_link','p_token text, p_phone text','bac3f744d8200f77e7caf2e26d8be8eb5c2b290c57dd0024444b49ec776a5df9'),
('save_dvi_item','p_dvi uuid, p_category text, p_title text, p_condition text, p_notes text, p_cost numeric, p_item uuid, p_expected_updated_at timestamp with time zone','00f3a396e5c5f14ae4f29e3e8efccc74e5c7f376655331028b0fa2ab2cb5818e'),
('schedule_estimate_followup','','ae7b3a7171b344da2de161c601988bc73c1a613175cf4d78c774286d41bfcd7f'),
('schedule_service_feedback','','f4f5a0d01e3e3ff071dfea80ce75ef1cbea68d3c86ac3313f79f68817b61650e'),
('sync_approved_work','','8c8c518142da4fb7533f0ae6767739751ecb50ecb8b239bfed7d0e608ddddcd7')
 ) SELECT string_agg(e.name, ', ') INTO bad FROM expected e
 WHERE NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=e.name AND pg_get_function_identity_arguments(p.oid)=e.arguments AND encode(extensions.digest(p.prosrc,'sha256'),'hex')=e.hash);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Critical function body missing or different from release: %',bad; END IF;
 RAISE NOTICE 'PASS: persona workflow tables, RLS, columns, RPC grants and 27 critical function hashes match release 0024';
END;
END
$repair$;

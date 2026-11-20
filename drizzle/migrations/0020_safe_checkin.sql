-- Preserve long bookings made before pickup promises had a dedicated field.
ALTER TABLE public.appointments ADD COLUMN promised_pickup_at timestamptz;
UPDATE public.appointments
SET promised_pickup_at=ends_at, ends_at=starts_at+interval '30 minutes'
WHERE kind='service' AND ends_at>starts_at+interval '12 hours';
ALTER TABLE public.appointments DROP CONSTRAINT appointments_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_check CHECK (
  ends_at>starts_at AND ends_at<=starts_at+interval '12 hours'
) NOT VALID;

CREATE OR REPLACE FUNCTION public.quick_add_order(p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := require_permission('ro.create');
  c jsonb := p->'customer'; v jsonb := p->'vehicle';
  v_cust uuid := nullif(c->>'id', '')::uuid;
  v_veh uuid := nullif(v->>'id', '')::uuid;
  v_status uuid; v_ro uuid; v_num bigint;
  v_eta timestamptz;
  v_appointment uuid := nullif(p->>'appointmentId', '')::uuid;
  v_promised timestamptz;
BEGIN
  IF v_appointment IS NOT NULL THEN
    PERFORM 1 FROM shops WHERE id=v_shop FOR NO KEY UPDATE;
    SELECT promised_pickup_at INTO v_promised FROM appointments
      WHERE id=v_appointment AND shop_id=v_shop AND kind='service'
        AND state IN ('booked','arrived') AND repair_order_id IS NULL
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'APPOINTMENT_UNAVAILABLE' USING DETAIL='This appointment is no longer available for check-in. Refresh the board.';
    END IF;
  END IF;
  IF v_cust IS NOT NULL THEN
    PERFORM 1 FROM customers WHERE id = v_cust AND shop_id = v_shop;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Customer not found'; END IF;
  ELSE
    IF coalesce(trim(c->>'firstName'), '') = '' OR coalesce(trim(c->>'lastName'), '') = '' OR coalesce(trim(c->>'phoneMobile'), '') = '' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Customer first name, last name and mobile phone are required';
    END IF;
    IF v_cust IS NULL THEN
      INSERT INTO customers (shop_id, first_name, last_name, phone_mobile, email, whatsapp_opt_in, whatsapp_opt_in_at, whatsapp_opt_in_source)
      VALUES (v_shop, trim(c->>'firstName'), trim(c->>'lastName'), c->>'phoneMobile', nullif(c->>'email', ''),
        coalesce((c->>'whatsappOptIn')::boolean, false),
        CASE WHEN coalesce((c->>'whatsappOptIn')::boolean, false) THEN now() END,
        CASE WHEN coalesce((c->>'whatsappOptIn')::boolean, false) THEN 'verbal' END)
      RETURNING id INTO v_cust;
    END IF;
  END IF;

  IF v_veh IS NOT NULL THEN
    PERFORM 1 FROM vehicles WHERE id = v_veh AND shop_id = v_shop AND customer_id = v_cust;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Vehicle not found'; END IF;
  ELSE
    IF v_veh IS NULL THEN
      IF nullif(v->>'year', '') IS NULL OR coalesce(trim(v->>'make'), '') = '' OR coalesce(trim(v->>'model'), '') = '' THEN
        RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Vehicle year, make and model are required';
      END IF;
      INSERT INTO vehicles (shop_id, customer_id, vin, year, make, model, license_plate, odometer_in)
      VALUES (v_shop, v_cust, nullif(upper(v->>'vin'), ''), (v->>'year')::int, trim(v->>'make'), trim(v->>'model'), nullif(upper(v->>'licensePlate'), ''), nullif(v->>'odometerIn', '')::int)
      RETURNING id INTO v_veh;
    END IF;
  END IF;

  IF nullif(v->>'odometerIn', '') IS NOT NULL THEN
    UPDATE vehicles SET odometer_in=(v->>'odometerIn')::int
      WHERE id=v_veh AND shop_id=v_shop AND customer_id=v_cust;
  END IF;

  SELECT id INTO v_status FROM status_pipelines WHERE shop_id = v_shop AND status_code = 'CHECKED_IN';
  IF v_status IS NULL THEN
    SELECT id INTO v_status FROM status_pipelines WHERE shop_id = v_shop AND NOT is_terminal ORDER BY step_order LIMIT 1;
  END IF;
  IF v_status IS NULL THEN RAISE EXCEPTION 'INTERNAL' USING DETAIL = 'Shop has no status pipeline'; END IF;

  UPDATE ro_sequences SET next_value = next_value + 1 WHERE shop_id = v_shop RETURNING next_value - 1 INTO v_num;
  IF v_num IS NULL THEN RAISE EXCEPTION 'INTERNAL' USING DETAIL = 'RO sequence missing for shop'; END IF;

  -- Calculate Promised / ETA due timestamp: prioritize explicit etaDueAt, fallback to etaMinutes
  v_eta := coalesce(
    nullif(p->>'etaDueAt', '')::timestamptz,
    CASE WHEN nullif(p->>'etaMinutes', '')::int > 0 THEN now() + make_interval(mins => (p->>'etaMinutes')::int) END,
    v_promised
  );

  INSERT INTO repair_orders (shop_id, customer_id, vehicle_id, ro_number, concern, keytag, current_status_id, wait_type, eta_due_at, service_advisor_id, created_by, dvi_status)
  VALUES (v_shop, v_cust, v_veh, v_num::text, nullif(p->>'concern', ''), nullif(p->>'keytag', ''), v_status,
    coalesce(nullif(p->>'waitType', ''), 'dropoff'),
    v_eta,
    auth.uid(), auth.uid(), 'in_progress')
  RETURNING id INTO v_ro;

  IF v_appointment IS NOT NULL THEN
    UPDATE appointments SET state='completed', repair_order_id=v_ro
      WHERE id=v_appointment AND shop_id=v_shop;
  END IF;

  INSERT INTO audit_events (shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (v_shop, v_ro, auth.uid(), 'RO_CREATED', jsonb_build_object('roNumber', v_num::text));

  RETURN v_ro;
END $$;

CREATE OR REPLACE FUNCTION public.operations_action(p_action text,p_order uuid DEFAULT NULL,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
#variable_conflict use_column
<<workflow>>
DECLARE s uuid:=require_permission('board.view'); o repair_orders%ROWTYPE; d dvi_inspections%ROWTYPE;
 t work_tasks%ROWTYPE; r part_requests%ROWTYPE; a appointments%ROWTYPE; inv invoices%ROWTYPE;
 id uuid; result jsonb:='{}'; row_item jsonb; subtotal bigint:=0; amount bigint; balance bigint; net bigint; state text; target uuid; promised timestamptz;
BEGIN
 IF p_order IS NOT NULL THEN
 SELECT * INTO o FROM repair_orders WHERE id=p_order AND shop_id=s FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF o.is_archived AND p_action NOT IN ('followup','followup_done','reply','invoice','payment','refund','clock_stop','customer_email') THEN RAISE EXCEPTION 'ORDER_ARCHIVED'; END IF;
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
 IF NOT has_permission('ro.assign_bay') AND o.assigned_technician_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_action='clock_start' THEN
 SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=o.id ORDER BY version DESC LIMIT 1;
 IF d.customer_authorized_at IS NULL OR d.advisor_acknowledged_at IS NULL OR NOT EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id AND customer_approved=true) THEN RAISE EXCEPTION 'WORK_NOT_AUTHORIZED'; END IF;
 INSERT INTO labor_entries(shop_id,repair_order_id,user_id) VALUES(s,o.id,auth.uid());
 ELSE UPDATE labor_entries SET stopped_at=now(),note=left(p_data->>'note',1000) WHERE repair_order_id=o.id AND user_id=auth.uid() AND stopped_at IS NULL; END IF;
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
 UPDATE appointments SET state=workflow.state WHERE appointments.id=workflow.id AND shop_id=s AND appointments.state IN ('booked','arrived');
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
 INSERT INTO appointments(shop_id,repair_order_id,title,phone,kind,starts_at,ends_at,promised_pickup_at,bay_id,note)
 VALUES(s,o.id,btrim(p_data->>'title'),p_data->>'phone',p_data->>'kind',(p_data->>'startsAt')::timestamptz,(p_data->>'endsAt')::timestamptz,promised,target,left(p_data->>'note',1000));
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
 INSERT INTO invoices(shop_id,repair_order_id,number,currency,lines,subtotal_cents,tax_cents,total_cents,note)
 SELECT s,o.id,p_data->>'number',coalesce(o.totals_currency,(SELECT currency_code FROM dvi_inspections WHERE repair_order_id=o.id AND sent_at IS NOT NULL ORDER BY version DESC LIMIT 1),shops.currency_code),p_data->'lines',subtotal,coalesce((p_data->>'taxCents')::bigint,0),subtotal+coalesce((p_data->>'taxCents')::bigint,0),p_data->>'note' FROM shops WHERE shops.id=s RETURNING invoices.id INTO id;
 UPDATE repair_orders SET invoice_number=p_data->>'number',invoiced_total_cents=subtotal+coalesce((p_data->>'taxCents')::bigint,0),totals_currency=(SELECT currency FROM invoices WHERE invoices.id=workflow.id),totals_updated_at=now(),row_version=row_version+1 WHERE repair_orders.id=o.id;
 ELSIF p_action IN ('payment','refund','invoice_void') THEN
 PERFORM require_permission('reports.shop');
 SELECT * INTO inv FROM invoices WHERE invoices.id=(p_data->>'invoiceId')::uuid AND shop_id=s FOR UPDATE;
 IF inv.id IS NULL OR (p_order IS NOT NULL AND inv.repair_order_id<>p_order) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p_action<>'invoice_void' AND EXISTS(SELECT 1 FROM payment_records WHERE request_id=(p_data->>'requestId')::uuid AND invoice_id=inv.id AND kind=p_action AND amount_cents=(p_data->>'amountCents')::bigint AND method=p_data->>'method' AND reference=p_data->>'reference') THEN RETURN '{}'; END IF;
 SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_cents ELSE -amount_cents END),0) INTO net FROM payment_records WHERE invoice_id=inv.id;
 IF p_action='invoice_void' THEN
 IF net<>0 THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Refund recorded payments before voiding'; END IF;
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

-- Correct intake mistakes before any service evidence or customer access exists.
CREATE FUNCTION public.correct_order_identity(
  p_order uuid, p_customer uuid, p_vehicle uuid, p_reason text, p_expected_version integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  s uuid:=require_permission('ro.reopen');
  o repair_orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM repair_orders WHERE id=p_order AND shop_id=s FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL='Repair order not found'; END IF;
  IF o.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL='Refresh the order before correcting check-in.';
  END IF;
  IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Enter a reason for the correction.';
  END IF;
  IF o.is_archived OR NOT EXISTS (
    SELECT 1 FROM status_pipelines WHERE id=o.current_status_id AND status_code='CHECKED_IN'
  ) OR EXISTS (SELECT 1 FROM dvi_inspections WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM service_links WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM messages WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM service_documents WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM service_updates WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM invoices WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM labor_entries WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM part_requests WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM service_conversations WHERE repair_order_id=o.id)
    OR EXISTS (SELECT 1 FROM appointments WHERE repair_order_id=o.id AND kind='collection')
    OR o.invoiced_total_cents IS NOT NULL OR o.performed_total_cents IS NOT NULL THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='This order has service history or customer access. Preserve it and create a new order with the correct identity.';
  END IF;
  PERFORM 1 FROM vehicles WHERE id=p_vehicle AND shop_id=s AND customer_id=p_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL='Vehicle does not belong to that customer in this shop'; END IF;
  IF o.customer_id=p_customer AND o.vehicle_id=p_vehicle THEN RETURN; END IF;
  UPDATE repair_orders SET customer_id=p_customer,vehicle_id=p_vehicle,row_version=row_version+1 WHERE id=o.id;
  INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
    VALUES(s,o.id,auth.uid(),'RO_IDENTITY_CORRECTED',jsonb_build_object(
      'fromCustomerId',o.customer_id,'fromVehicleId',o.vehicle_id,
      'toCustomerId',p_customer,'toVehicleId',p_vehicle,'reason',btrim(p_reason)));
END $$;
REVOKE ALL ON FUNCTION public.correct_order_identity(uuid,uuid,uuid,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.correct_order_identity(uuid,uuid,uuid,text,integer) TO authenticated;

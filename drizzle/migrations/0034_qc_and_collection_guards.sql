-- Allow a QC failure to be reported even when a check could not be completed.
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
 IF p_action IN ('task','clock_start','qc') AND EXISTS(SELECT FROM status_pipelines WHERE id=o.current_status_id AND is_terminal)
 THEN RAISE EXCEPTION 'ORDER_CLOSED'; END IF;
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
 IF d.submitted_at IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Service advisor must submit the inspection first'; END IF;
 UPDATE dvi_inspections SET reviewed_at=now(),reviewed_by=auth.uid() WHERE id=d.id;
 END IF;
 ELSIF p_action='task' THEN
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM require_permission('repair.perform');
 IF NOT has_permission('ro.assign_bay') AND o.assigned_technician_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO t FROM work_tasks WHERE id=(p_data->>'id')::uuid AND repair_order_id=o.id FOR UPDATE;
 state:=p_data->>'state';
 IF t.id IS NULL OR (t.state='done' AND state='done') OR t.state='superseded' OR state NOT IN ('working','blocked','done','pending') OR state IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 IF state='blocked' AND length(btrim(coalesce(p_data->>'note',''))) < 3 THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Explain the blocker'; END IF;
 SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=o.id ORDER BY version DESC LIMIT 1;
 IF d.customer_authorized_at IS NULL OR d.advisor_acknowledged_at IS NULL OR NOT EXISTS(SELECT 1 FROM dvi_items WHERE id=t.dvi_item_id AND dvi_id=d.id AND customer_approved=true) THEN
 RAISE EXCEPTION 'WORK_NOT_AUTHORIZED' USING DETAIL='Only approved work in the latest acknowledged estimate can be performed'; END IF;
 UPDATE work_tasks SET state=workflow.state,blocker=nullif(p_data->>'note',''),updated_at=now(),
 completed_at=CASE WHEN workflow.state='done' THEN clock_timestamp() END,completed_by=CASE WHEN workflow.state='done' THEN auth.uid() END WHERE work_tasks.id=t.id;
 UPDATE repair_orders SET qc_status='pending',row_version=row_version+1 WHERE repair_orders.id=o.id;
 ELSIF p_action IN ('clock_start','clock_stop') THEN
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p_action='clock_start' THEN
 PERFORM require_permission('repair.perform');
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
 UPDATE part_requests SET state=workflow.state,vendor_id=coalesce(target,r.vendor_id),eta=CASE WHEN p_data ? 'eta' THEN nullif(p_data->>'eta','')::timestamptz ELSE r.eta END,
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
 IF (p_data->>'passed')::boolean AND (
   p_data->'roadTest' IS DISTINCT FROM 'true'::jsonb OR
   p_data->'repairCheck' IS DISTINCT FROM 'true'::jsonb
 ) THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Complete the road test and repair verification before passing QC'; END IF;
 IF p_data ? 'expectedVersion' AND (p_data->>'expectedVersion')::int IS DISTINCT FROM o.row_version THEN
   RAISE EXCEPTION 'STALE_VERSION';
 END IF;
 IF o.qc_status='failed' AND (p_data->>'passed')::boolean THEN
   SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=o.id ORDER BY version DESC LIMIT 1;
   IF EXISTS(SELECT FROM work_tasks w JOIN dvi_items i ON i.id=w.dvi_item_id
     WHERE w.repair_order_id=o.id AND i.dvi_id=d.id AND i.customer_approved AND w.state<>'superseded')
     AND NOT EXISTS(SELECT FROM work_tasks w JOIN dvi_items i ON i.id=w.dvi_item_id
     WHERE w.repair_order_id=o.id AND i.dvi_id=d.id AND i.customer_approved AND w.state='done' AND w.completed_at>o.qc_failed_at)
   THEN RAISE EXCEPTION 'REWORK_REQUIRED'; END IF;
 END IF;
 UPDATE repair_orders SET qc_status=CASE WHEN (p_data->>'passed')::boolean THEN 'passed' ELSE 'failed' END,
 qc_failed_at=CASE WHEN NOT (p_data->>'passed')::boolean THEN clock_timestamp() END,
 qc_failure_note=CASE WHEN NOT (p_data->>'passed')::boolean THEN btrim(p_data->>'note') END,
 row_version=row_version+1 WHERE repair_orders.id=o.id;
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
 IF target=auth.uid() OR p_data->>'role' NOT IN ('owner','advisor','technician','quality_analyst','parts_specialist') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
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
-- Keep the existing appointment history. Do not silently cancel duplicate bookings.
-- The shop lock is shared by both staff and customer booking RPCs.
CREATE OR REPLACE FUNCTION shop_admin.guard_handover() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE active_invoice invoices%ROWTYPE;
BEGIN
 IF NEW.kind<>'collection' OR NEW.state IN ('no_show','cancelled') THEN RETURN NEW; END IF;
 PERFORM 1 FROM shops WHERE id=NEW.shop_id FOR UPDATE;
 IF EXISTS(SELECT FROM appointments WHERE repair_order_id=NEW.repair_order_id AND kind='collection'
           AND id<>NEW.id AND state='completed') THEN RAISE EXCEPTION 'ALREADY_COLLECTED'; END IF;
 IF EXISTS(SELECT FROM appointments WHERE repair_order_id=NEW.repair_order_id AND kind='collection'
           AND id<>NEW.id AND state IN ('arrived','booked')) THEN RAISE EXCEPTION 'PICKUP_EXISTS'; END IF;
 IF NEW.state='completed' THEN
   IF TG_OP='INSERT' OR OLD.state<>'arrived' THEN RAISE EXCEPTION 'ARRIVAL_REQUIRED'; END IF;
   -- Booking takes the shop lock first. Fail fast if billing or a stage change
   -- already holds the order or invoice lock. This avoids reversing lock waits.
   BEGIN
     PERFORM 1 FROM repair_orders r JOIN status_pipelines s ON s.id=r.current_status_id
     WHERE r.id=NEW.repair_order_id AND r.shop_id=NEW.shop_id AND s.is_terminal
       AND r.qc_status<>'failed' AND NOT r.is_archived
     FOR UPDATE OF r NOWAIT;
     IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_READY'; END IF;
     SELECT * INTO active_invoice FROM invoices
     WHERE repair_order_id=NEW.repair_order_id AND shop_id=NEW.shop_id AND state='issued'
     FOR UPDATE NOWAIT;
     IF FOUND AND active_invoice.total_cents > (
       SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_cents ELSE -amount_cents END),0)
       FROM payment_records WHERE invoice_id=active_invoice.id AND shop_id=NEW.shop_id
     ) THEN RAISE EXCEPTION 'OUTSTANDING_BALANCE'; END IF;
   EXCEPTION WHEN lock_not_available THEN
     RAISE EXCEPTION 'HANDOVER_RETRY';
   END;
   NEW.collected_at:=clock_timestamp();
   NEW.collected_by:=auth.uid();
 END IF;
 RETURN NEW;
END $$;

--> statement-breakpoint
CREATE OR REPLACE VIEW public.board_orders WITH (security_invoker = on) AS
SELECT ro.id, ro.shop_id, ro.ro_number, ro.concern, ro.keytag, ro.wait_type,
  ro.current_status_id, ro.status_updated_at, ro.eta_due_at, ro.bay_id, ro.parts_vendor_id,
  ro.service_advisor_id, ro.assigned_technician_id,
  ro.dvi_status, ro.qc_status, ro.is_archived, ro.row_version, ro.created_at,
  c.id AS customer_id, c.first_name AS customer_first_name, c.last_name AS customer_last_name,
  c.phone_mobile AS customer_phone, c.whatsapp_opt_in,
  v.id AS vehicle_id, v.year AS vehicle_year, v.make AS vehicle_make, v.model AS vehicle_model,
  v.license_plate, v.vin,
  EXISTS (
    SELECT FROM public.appointments a
    WHERE a.shop_id=ro.shop_id AND a.repair_order_id=ro.id AND a.kind='collection' AND a.state='completed'
  ) AS is_collected
FROM public.repair_orders ro
JOIN public.customers c ON c.id = ro.customer_id
JOIN public.vehicles v ON v.id = ro.vehicle_id;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.portal_get(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_order uuid := portal_order(p_token); d dvi_inspections%ROWTYPE; o repair_orders%ROWTYPE;
  v_shop shops%ROWTYPE; v_status status_pipelines%ROWTYPE; v_vehicle text; v_customer text; v_advisor text; v_history jsonb; v_versions jsonb; v_collected boolean;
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
  SELECT EXISTS(SELECT FROM appointments WHERE shop_id=o.shop_id AND repair_order_id=o.id
    AND kind='collection' AND state='completed') INTO v_collected;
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
    'status',CASE WHEN v_collected THEN 'Vehicle collected' ELSE v_status.label END,'statusCode',v_status.status_code,'eta',o.eta_due_at,'isComplete',v_status.is_terminal,'isArchived',o.is_archived,'isCollected',v_collected,
    'advisor',v_advisor,'updatedAt',greatest(o.updated_at,d.updated_at),
    'timeline',v_history,'checkedInAt',o.created_at,
    'totals',jsonb_build_object('performedCents',o.performed_total_cents,'invoicedCents',o.invoiced_total_cents,'currency',o.totals_currency,'updatedAt',o.totals_updated_at),
    'revisionPending',EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=o.id AND sent_at IS NULL)
  );
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.portal_collection(p_token text,p_start timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE order_id uuid:=portal_order(p_token); o repair_orders%ROWTYPE; shop shops%ROWTYPE; slots jsonb; chosen boolean;
BEGIN
 IF order_id IS NULL THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 SELECT * INTO o FROM repair_orders WHERE id=order_id FOR UPDATE;
 IF portal_order(p_token) IS DISTINCT FROM o.id THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 SELECT * INTO shop FROM shops WHERE id=o.shop_id FOR UPDATE;
 IF EXISTS(SELECT FROM appointments WHERE repair_order_id=o.id AND kind='collection' AND state='completed') THEN
   IF p_start IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_COLLECTED'; END IF;
   RETURN jsonb_build_object('slots','[]'::jsonb,'booking',NULL,'collected',true);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM status_pipelines WHERE id=o.current_status_id AND is_terminal) THEN
 IF p_start IS NOT NULL THEN RAISE EXCEPTION 'ORDER_NOT_READY'; END IF;
 RETURN jsonb_build_object('slots','[]'::jsonb,'booking',NULL); END IF;
 IF EXISTS(SELECT FROM appointments WHERE repair_order_id=o.id AND kind='collection' AND state='arrived') THEN
   IF p_start IS NOT NULL THEN RAISE EXCEPTION 'PICKUP_EXISTS'; END IF;
   RETURN jsonb_build_object('slots','[]'::jsonb,'booking',NULL,'arrived',true);
 END IF;
 IF shop_admin.features(shop.id)->>'scheduling'='false' THEN
   IF p_start IS NOT NULL THEN RAISE EXCEPTION 'MODULE_DISABLED'; END IF;
   RETURN jsonb_build_object('slots','[]'::jsonb,'disabled',true,'booking',(SELECT starts_at FROM appointments
      WHERE repair_order_id=o.id AND kind='collection' AND state='booked' ORDER BY created_at DESC LIMIT 1));
 END IF;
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

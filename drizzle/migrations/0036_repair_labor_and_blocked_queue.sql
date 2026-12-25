-- Keep work-task transitions and order-level labor clocks consistent under the order lock.
CREATE OR REPLACE FUNCTION public.operations_action(p_action text,p_order uuid DEFAULT NULL,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
#variable_conflict use_column
<<workflow>>
DECLARE s uuid:=require_permission('board.view'); o repair_orders%ROWTYPE; d dvi_inspections%ROWTYPE;
 t work_tasks%ROWTYPE; r part_requests%ROWTYPE; a appointments%ROWTYPE; inv invoices%ROWTYPE;
 stopped_clocks integer; id uuid; result jsonb:='{}'; row_item jsonb; subtotal bigint:=0; amount bigint; balance bigint; net bigint; state text; target uuid; promised timestamptz; issue_currency text; linked_customer uuid; linked_vehicle uuid;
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
 -- Labor is tracked per order. Keep clocks running while another approved task is
 -- actively being worked, and stop them when the last active task leaves work.
 p_data:=p_data || jsonb_build_object('title',t.title,'laborStopped',0);
 IF workflow.state<>'working' AND NOT EXISTS(
   SELECT FROM work_tasks w JOIN dvi_items i ON i.id=w.dvi_item_id
   WHERE w.repair_order_id=o.id AND w.state='working' AND i.dvi_id=d.id AND i.customer_approved
 ) THEN
   UPDATE labor_entries SET stopped_at=clock_timestamp(),note=left(
     CASE workflow.state WHEN 'blocked' THEN 'Repair blocked' WHEN 'done' THEN 'Repair completed'
       ELSE 'Repair returned for rework' END || ': ' || t.title ||
     coalesce(' — ' || nullif(btrim(p_data->>'note'),''),''),1000
   ) WHERE repair_order_id=o.id AND stopped_at IS NULL;
   GET DIAGNOSTICS stopped_clocks = ROW_COUNT;
   p_data:=p_data || jsonb_build_object('laborStopped',stopped_clocks);
 END IF;
 UPDATE repair_orders SET qc_status='pending',row_version=row_version+1 WHERE repair_orders.id=o.id;
 ELSIF p_action IN ('clock_start','clock_stop') THEN
 IF p_order IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p_action='clock_start' THEN
 PERFORM require_permission('repair.perform');
 IF NOT has_permission('ro.assign_bay') AND o.assigned_technician_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=o.id ORDER BY version DESC LIMIT 1;
 IF d.customer_authorized_at IS NULL OR d.advisor_acknowledged_at IS NULL OR NOT EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id AND customer_approved=true) THEN RAISE EXCEPTION 'WORK_NOT_AUTHORIZED'; END IF;
 IF NOT EXISTS(
   SELECT FROM work_tasks w JOIN dvi_items i ON i.id=w.dvi_item_id
   WHERE w.repair_order_id=o.id AND w.state='working' AND i.dvi_id=d.id AND i.customer_approved
 ) THEN RAISE EXCEPTION 'NO_ACTIVE_REPAIR'; END IF;
 INSERT INTO labor_entries(shop_id,repair_order_id,user_id,started_at) VALUES(s,o.id,auth.uid(),clock_timestamp());
 ELSE UPDATE labor_entries SET stopped_at=clock_timestamp(),note=left(p_data->>'note',1000) WHERE repair_order_id=o.id AND user_id=auth.uid() AND stopped_at IS NULL;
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
 p_data:=p_data || jsonb_build_object('title',r.title);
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
CREATE OR REPLACE FUNCTION public.work_queue_page(p_queue text, p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 WITH ctx AS MATERIALIZED (
   SELECT current_shop_id() AS shop, my_permissions() AS perms, auth.uid() AS actor
 ), active AS MATERIALIZED (
   SELECT r.id,r.assigned_technician_id,r.qc_status,s.is_terminal,s.status_code,
          d.id AS dvi,d.sent_at,d.customer_authorized_at,d.advisor_acknowledged_at
   FROM ctx c JOIN repair_orders r ON r.shop_id=c.shop
   JOIN status_pipelines s ON s.id=r.current_status_id
   LEFT JOIN LATERAL (SELECT * FROM dvi_inspections WHERE repair_order_id=r.id ORDER BY version DESC LIMIT 1) d ON true
   WHERE NOT r.is_archived AND 'board.view'=ANY(c.perms)
 ), membership AS MATERIALIZED (
   SELECT 'mine' AS queue,a.id FROM active a,ctx c WHERE NOT a.is_terminal AND 'repair.perform'=ANY(c.perms)
      AND a.assigned_technician_id=c.actor
   UNION ALL
   SELECT 'handoffs',a.id FROM active a,ctx c WHERE NOT a.is_terminal
     AND ('dvi.edit'=ANY(c.perms) OR 'dvi.send'=ANY(c.perms)) AND a.advisor_acknowledged_at IS NULL
     AND (a.dvi IS NOT NULL OR a.status_code IN ('CHECKED_IN','DVI_INSPECTION'))
   UNION ALL
   SELECT 'pickup',a.id FROM active a,ctx c WHERE a.is_terminal AND 'ro.create'=ANY(c.perms)
      AND NOT EXISTS(SELECT FROM appointments WHERE repair_order_id=a.id AND kind='collection' AND state='completed')
   UNION ALL
   SELECT 'parts',a.id FROM active a,ctx c WHERE NOT a.is_terminal AND 'parts.manage'=ANY(c.perms)
      AND EXISTS(SELECT FROM part_requests WHERE shop_id=c.shop AND repair_order_id=a.id AND state IN ('requested','ordered','backordered'))
   UNION ALL
   SELECT CASE WHEN a.qc_status='failed' THEN 'recheck' ELSE 'qc' END,a.id FROM active a,ctx c
      WHERE NOT a.is_terminal AND 'qc.signoff'=ANY(c.perms) AND a.qc_status<>'passed'
      AND (a.status_code='QUALITY_CONTROL' OR a.qc_status='failed')
   UNION ALL
   SELECT DISTINCT 'followups',f.repair_order_id FROM ctx c JOIN followups f ON f.shop_id=c.shop
     WHERE 'messages.send'=ANY(c.perms) AND f.completed_at IS NULL
   UNION ALL
   SELECT 'questions',q.repair_order_id FROM (
     SELECT DISTINCT ON (m.repair_order_id) m.repair_order_id,m.direction
     FROM ctx c JOIN service_conversations m ON m.shop_id=c.shop WHERE 'messages.send'=ANY(c.perms)
     ORDER BY m.repair_order_id,m.created_at DESC,m.id DESC
   ) q WHERE q.direction<>'shop'
 ), page AS (
   SELECT b.* FROM membership m JOIN board_orders b ON b.id=m.id JOIN ctx c ON c.shop=b.shop_id
   WHERE m.queue=p_queue AND 'board.view'=ANY(c.perms)
   ORDER BY b.eta_due_at NULLS LAST,b.created_at,b.id LIMIT 25 OFFSET (greatest(0,p_page)::bigint*25)
 ), details AS (
   SELECT b.*,s.label AS status_label,d.version,d.submitted_at,d.sent_at,d.customer_authorized_at,d.advisor_acknowledged_at,
     w.tasks,w.finished,w.blocked,
     (SELECT count(*) FROM part_requests WHERE shop_id=c.shop AND repair_order_id=b.id AND state IN ('requested','ordered','backordered') AND 'parts.manage'=ANY(c.perms)) AS open_parts,
     (SELECT body FROM service_conversations WHERE shop_id=c.shop AND repair_order_id=b.id AND p_queue='questions' ORDER BY created_at DESC,id DESC LIMIT 1) AS question,
     (SELECT jsonb_agg(jsonb_build_object('id',id,'title',title,'due_at',due_at) ORDER BY due_at) FROM followups
       WHERE shop_id=c.shop AND repair_order_id=b.id AND completed_at IS NULL AND 'messages.send'=ANY(c.perms)) AS waiting
   FROM page b JOIN ctx c ON c.shop=b.shop_id JOIN status_pipelines s ON s.id=b.current_status_id
   LEFT JOIN LATERAL (SELECT * FROM dvi_inspections WHERE repair_order_id=b.id ORDER BY version DESC LIMIT 1) d
       ON c.perms && ARRAY['dvi.view','dvi.edit','dvi.send','repair.perform','qc.signoff']
   LEFT JOIN LATERAL (
     SELECT count(*) tasks,count(*) FILTER(WHERE t.state='done') finished,
       count(*) FILTER(WHERE t.state='blocked') blocked FROM work_tasks t
       JOIN dvi_items i ON i.id=t.dvi_item_id AND i.dvi_id=d.id AND i.customer_approved
       WHERE t.repair_order_id=b.id AND t.state<>'superseded'
   ) w ON true
 )
 SELECT jsonb_build_object('counts',coalesce((SELECT jsonb_object_agg(queue,n) FROM
    (SELECT queue,count(*) n FROM membership GROUP BY queue) counts),'{}'),
    'items',coalesce((SELECT jsonb_agg(d ORDER BY d.eta_due_at NULLS LAST,d.created_at,d.id) FROM details d),'[]'))
$$;

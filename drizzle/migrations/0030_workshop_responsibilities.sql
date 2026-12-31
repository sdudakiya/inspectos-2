-- Split the former combined inspection/repair privilege. Keep intentional shop and
-- individual denials in effect for repairs when they applied to both capabilities.
ALTER TABLE public.app_role_permissions DROP CONSTRAINT app_role_permissions_permission_check;
ALTER TABLE public.app_role_permissions ADD CONSTRAINT app_role_permissions_permission_check CHECK (
 permission IN ('board.view','ro.create','ro.transition','ro.reopen','ro.archive','ro.assign_bay',
 'dvi.view','dvi.edit','dvi.send','repair.perform','qc.signoff','messages.view','messages.send',
 'customers.consent','parts.manage','settings.shop','settings.pipeline','staff.manage',
 'reports.shop','reports.mso','roles.manage'));
INSERT INTO public.app_role_permissions(role,permission,enabled)
 SELECT role,'repair.perform',enabled AND role IN ('technician','owner','mso_admin','app_manager')
 FROM public.app_role_permissions WHERE permission='dvi.edit';
INSERT INTO public.app_role_permissions(role,permission,enabled)
 SELECT 'quality_analyst',permission,permission IN ('board.view','dvi.view','qc.signoff')
 FROM public.app_role_permissions WHERE role='owner';
INSERT INTO shop_admin.exceptions(shop_id,role,permission,subject,enabled,delegated,actor)
 SELECT shop_id,role,'repair.perform',subject,false,false,actor FROM shop_admin.exceptions
 WHERE permission='dvi.edit' AND NOT enabled AND role IN ('technician','owner','mso_admin');
UPDATE public.app_role_permissions SET enabled=false,updated_at=now()
 WHERE (role='technician' AND permission='dvi.edit')
 OR (role IN ('technician','advisor') AND permission='qc.signoff');
-- Old explicit overrides are retained and remain visible in the access explorer.
INSERT INTO shop_admin.revisions(reason,rules) VALUES('Separate advisor inspections, technician repairs and quality checks',shop_admin.rules());

ALTER TABLE public.repair_orders ADD COLUMN qc_failed_at timestamptz, ADD COLUMN qc_failure_note text;
UPDATE public.repair_orders r SET qc_failed_at=clock_timestamp(),
 qc_failure_note=(SELECT payload->>'note' FROM public.audit_events WHERE repair_order_id=r.id
 AND event_type='WORKFLOW_QC' AND payload->>'passed'='false' ORDER BY created_at DESC LIMIT 1)
 WHERE qc_status='failed';
--> statement-breakpoint
-- Task changes and estimate revisions may reset a pass, but cannot erase a failure.
CREATE FUNCTION shop_admin.guard_failed_check() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF OLD.qc_status='failed' THEN
   IF NEW.current_status_id IS DISTINCT FROM OLD.current_status_id AND
     EXISTS(SELECT FROM status_pipelines WHERE id=NEW.current_status_id AND is_terminal) THEN
     RAISE EXCEPTION 'QC_RECHECK_REQUIRED';
   END IF;
   IF NEW.qc_status='pending' THEN NEW.qc_status:='failed'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER failed_check BEFORE UPDATE ON public.repair_orders
 FOR EACH ROW EXECUTE FUNCTION shop_admin.guard_failed_check();
--> statement-breakpoint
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
 IF NOT coalesce((p_data->>'roadTest')::boolean,false) OR NOT coalesce((p_data->>'repairCheck')::boolean,false) THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Complete the road test and repair verification'; END IF;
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
CREATE OR REPLACE FUNCTION public.admin_change(action_name text,payload jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 u uuid:=auth.uid(); platform boolean:=shop_admin.manager(); s uuid:=(payload->>'shop')::uuid;
 t uuid; who uuid:=(payload->>'user')::uuid; v jsonb:=payload->'value'; k text:=payload->>'key';
 nm text:=trim(payload->>'name'); result jsonb:='{}'; inv shop_admin.invitations;
 protected_shops uuid[]; account_email text; enabled boolean:=(payload->>'enabled')::boolean; r app_role:=(payload->>'role')::app_role;
begin
 if u is null or action_name is null or jsonb_typeof(payload) is distinct from 'object' then raise exception 'FORBIDDEN'; end if;
 if not shop_admin.assurance_ok() then raise exception 'MFA_REQUIRED'; end if;
 if action_name in ('account','membership','branch_role') then
   if not platform and action_name<>'branch_role' then raise exception 'FORBIDDEN'; end if;
   perform pg_advisory_xact_lock(hashtext('shop_admin.owners'));
   protected_shops:=shop_admin.owned_shops(who);
 end if;
 if action_name='accept' then
   select * into inv from shop_admin.invitations where id=(payload->>'invite')::uuid and expires>now() for update;
   if not found then raise exception 'INVITATION_EXPIRED'; end if;
   select lower(email) into account_email from auth.users a where a.id=u and (to_jsonb(a)->>'email_confirmed_at') is not null;
   if account_email is distinct from inv.email or exists(select from profiles where id=u and not is_active) then raise exception 'FORBIDDEN'; end if;
   s:=inv.shop_id;
   select tenant_id into t from shops where id=s;
   if exists(select from shop_admin.members where user_id=u and tenant_id=t and suspended)
     or exists(select from shop_admin.assignments where shop_id=s and user_id=u)
     then raise exception 'MEMBERSHIP_CONFLICT'; end if;
   if not exists(select from profiles where id=u) then
     insert into profiles(id,shop_id,email) values(u,s,account_email);
     insert into user_roles(user_id,shop_id,role) values(u,s,inv.role);
   end if;
   insert into shop_admin.members(tenant_id,user_id,default_role) values(t,u,inv.role) on conflict do nothing;
   insert into shop_admin.assignments values(t,s,u,inv.role,false) on conflict do nothing;
   delete from shop_admin.invitations where id=inv.id;
 elsif action_name='local_branch' then
   if exists(select from labor_entries where user_id=u and stopped_at is null) then raise exception 'LABOR_RUNNING'; end if;
   if not has_permission('staff.manage') or workspace_role() not in ('owner','mso_admin','app_manager') or
    coalesce(length(nm),0) not between 2 and 100 or shop_admin.header('x-support-id') is not null then raise exception 'FORBIDDEN'; end if;
   if shop_admin.features(current_shop_id())->>'branches'='false' then raise exception 'MODULE_DISABLED'; end if;
   select tenant_id into strict t from shops where id=current_shop_id();
   insert into shops(name,tenant_id,subdomain) values(nm,t,'shop-'||gen_random_uuid()) returning id into s;
   perform seed_shop(s,false);
   if not platform then insert into shop_admin.assignments(tenant_id,shop_id,user_id) values(t,s,u); end if;
   insert into branch_access(shop_id,user_id) values(s,u) on conflict do nothing;
   result:=jsonb_build_object('shop',s);
 elsif action_name in ('account','membership') then
   result:=shop_admin.admin_change(action_name,payload);
   perform shop_admin.verify_owners(protected_shops);
   return result;
 elsif action_name='branch_role' then
   if s is distinct from current_shop_id() or not has_permission('staff.manage') or workspace_role() not in ('owner','mso_admin','app_manager')
      or who=u or r not in ('advisor','technician','quality_analyst','parts_specialist','owner') or exists(select from user_roles where user_id=who and role='app_manager') then raise exception 'FORBIDDEN'; end if;
   insert into shop_admin.assignments(tenant_id,shop_id,user_id,role_override)
    select h.tenant_id,s,who,r from shops h where h.id=s and shop_admin.member_role(who,s) is not null
    on conflict(shop_id,user_id) do update set role_override=excluded.role_override;
   if not found then raise exception 'NOT_FOUND'; end if;
   perform shop_admin.verify_owners(protected_shops);
 elsif action_name in ('override','remember') then
   if action_name='override' then
    if k is null or r is null then raise exception 'VALIDATION_FAILED'; end if;
    lock table shop_admin.exceptions in share row exclusive mode;
    if not platform and exists(select from shop_admin.exceptions e where e.shop_id=s and e.role=r and e.permission=k and e.subject is not distinct from who and not e.delegated) then raise exception 'FORBIDDEN'; end if;
   end if;
   return shop_admin.admin_change(action_name,payload);
 elsif not platform then raise exception 'FORBIDDEN';
 elsif action_name='activity' then
   -- Accept only resource names and outcomes, never query strings or customer content.
   return shop_admin.admin_change(action_name,jsonb_build_object('visit',(payload->>'visit')::uuid,
    'resource',left(payload->>'resource',64),'operation',left(payload->>'operation',20),'status',left(payload->>'status',8)));
 elsif action_name='cancel_invite' then
   delete from shop_admin.invitations where id=(payload->>'invite')::uuid returning shop_id into strict s;
 elsif action_name='update_shop' then
   if coalesce(length(nm),0) not between 2 and 100 or coalesce(payload->>'currency','') !~ '^[A-Z]{3}$' or not exists(select from pg_timezone_names where name=payload->>'timezone') then raise exception 'VALIDATION_FAILED'; end if;
   update shops set name=nm,timezone=payload->>'timezone',currency_code=payload->>'currency' where id=s;
   if not found then raise exception 'NOT_FOUND'; end if;
 elsif action_name='invite' then
   account_email:=lower(trim(payload->>'email'));
   if account_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception 'VALIDATION_FAILED'; end if;
   insert into shop_admin.invitations(shop_id,email,role) values(s,account_email,r)
   on conflict(shop_id,email) do update set role=excluded.role,id=excluded.id,expires=excluded.expires returning id into inv.id;
   result:=jsonb_build_object('id',inv.id);
 elsif action_name='accounts' then
   for who in select jsonb_array_elements_text(payload->'users')::uuid order by 1 loop
     perform public.admin_change('account',jsonb_build_object('user',who,'enabled',enabled));
   end loop;
   return result;
 elsif action_name='settings' then
   if jsonb_typeof(v) is distinct from 'object' or k is null then raise exception 'VALIDATION_FAILED'; end if;
   if k='Security' and v->>'requireMfa'='true' and coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','aal1')<>'aal2' then raise exception 'VERIFY_MFA_FIRST'; end if;
   if k='Security' and (coalesce((v->>'idleMinutes')::int,0) not between 1 and 1440 or jsonb_typeof(v->'requireMfa') is distinct from 'boolean') then raise exception 'VALIDATION_FAILED'; end if;
   if k='Audit' and coalesce((v->>'retentionDays')::int,0) not between 1 and 3650 then raise exception 'VALIDATION_FAILED'; end if;
   if k in ('General','Organizations') and not exists(select from pg_timezone_names where name=v->>'timezone') then raise exception 'INVALID_TIMEZONE'; end if;
   if k='Organizations' and (coalesce(v->>'currency','') !~ '^[A-Z]{3}$' or coalesce(v->>'country','') !~ '^[A-Z]{2}$') then raise exception 'VALIDATION_FAILED'; end if;
   if k='Financial' then
     if v->>'currency' !~ '^[A-Z]{3}$' or jsonb_typeof((v->>'rates')::jsonb) is distinct from 'object'
     or exists(select from jsonb_each((v->>'rates')::jsonb) x where x.key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}:[A-Z]{3}:[A-Z]{3}$'
       or jsonb_typeof(x.value)<>'number' or x.value::text::numeric<=0) then raise exception 'VALIDATION_FAILED'; end if;
   end if;
   if k='Features' or k like 'Features/%' then
     if k<>'Features' then select id into strict t from tenants where id=split_part(k,'/',2)::uuid; end if;
     if exists(select from jsonb_each(v) x where x.key not in ('scheduling','inspections','bays','parts','labor','billing','messaging','portal','reports','branches') or jsonb_typeof(x.value)<>'boolean') then raise exception 'VALIDATION_FAILED'; end if;
     if v->>'inspections'='false' and exists(select from shops h where (t is null or h.tenant_id=t) and h.feature_flags->>'require_dvi'='true') then raise exception 'INSPECTION_REQUIRED'; end if;
     insert into shop_admin.settings values(k,v) on conflict(category) do update set value=excluded.value;
   else return shop_admin.admin_change(action_name,payload); end if;
 else
   if action_name='publish' then
     lock table shop_admin.revisions in exclusive mode;
     lock table shop_admin.exceptions in share row exclusive mode;
     if exists(select from shop_admin.exceptions e where e.delegated and not ((v->'delegation') ? e.permission))
       and (enabled is null or payload->'reviewed' is distinct from (select coalesce(jsonb_agg(to_jsonb(e) order by e.shop_id,e.role,e.permission,e.subject),'[]') from shop_admin.exceptions e where e.delegated and not ((v->'delegation') ? e.permission))) then raise exception 'REVIEW_REQUIRED'; end if;
     if payload->'impact' is distinct from public.admin_read(case when enabled then 'impact' else 'impact_revoke' end) then raise exception 'STALE_PREVIEW'; end if;
     payload:=payload-'impact'-'reviewed';
   elsif action_name='draft' then
     if exists(select from jsonb_array_elements_text(v->'delegation') x where x='roles.manage' or not exists(select from app_role_permissions p where p.permission=x))
     or (v->'roles') ? 'app_manager' or exists(select from jsonb_each(v->'roles') x where x.value ? 'roles.manage') then raise exception 'FORBIDDEN'; end if;
   elsif action_name='extend' and exists(select from shop_admin.settings where category='Support' and value->>'extensions'='false') then raise exception 'EXTENSIONS_DISABLED';
   end if;
   return shop_admin.admin_change(action_name,payload);
 end if;
 insert into shop_admin.events(shop_id,action,details) values(s,action_name,payload-'invite'-'value');
 return result;
end $$;

--> statement-breakpoint
-- Also cover assignments made while moving to the labor stage.
CREATE FUNCTION shop_admin.guard_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r app_role;
BEGIN
 IF NEW.assigned_technician_id IS NOT NULL AND NEW.assigned_technician_id IS DISTINCT FROM OLD.assigned_technician_id THEN
   r:=shop_admin.member_role(NEW.assigned_technician_id,NEW.shop_id);
   IF r IS NULL OR r NOT IN ('technician','owner','mso_admin') OR NOT EXISTS(
      SELECT FROM shop_admin.effective(NEW.assigned_technician_id,NEW.shop_id,r)
      WHERE permission='repair.perform' AND enabled)
   THEN RAISE EXCEPTION 'TECHNICIAN_REQUIRED'; END IF;
 END IF;
 IF NEW.service_advisor_id IS NOT NULL AND NEW.service_advisor_id IS DISTINCT FROM OLD.service_advisor_id THEN
   r:=shop_admin.member_role(NEW.service_advisor_id,NEW.shop_id);
   IF r IS NULL OR r NOT IN ('advisor','owner','mso_admin') OR NOT EXISTS(
      SELECT FROM shop_admin.effective(NEW.service_advisor_id,NEW.shop_id,r)
      WHERE permission='dvi.edit' AND enabled)
   THEN RAISE EXCEPTION 'ADVISOR_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER workshop_assignment BEFORE UPDATE OF assigned_technician_id, service_advisor_id
 ON public.repair_orders FOR EACH ROW EXECUTE FUNCTION shop_admin.guard_assignment();

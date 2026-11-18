-- Additive shop operations. All mutations use guarded RPCs; core orders and
-- inspections remain read-only to clients. No existing estimate is rewritten.
CREATE TABLE public.work_tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 repair_order_id uuid NOT NULL REFERENCES repair_orders(id), dvi_item_id uuid UNIQUE REFERENCES dvi_items(id),
 title text NOT NULL, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','working','blocked','done','superseded')),
 blocker text, completed_by uuid REFERENCES profiles(id), completed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX work_tasks_order ON work_tasks(shop_id,repair_order_id);
CREATE TABLE public.labor_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 repair_order_id uuid NOT NULL REFERENCES repair_orders(id), user_id uuid NOT NULL REFERENCES profiles(id),
 started_at timestamptz NOT NULL DEFAULT now(), stopped_at timestamptz, note text,
 CHECK(stopped_at IS NULL OR stopped_at>=started_at)
);
CREATE UNIQUE INDEX labor_one_running ON labor_entries(user_id) WHERE stopped_at IS NULL;
CREATE INDEX labor_order ON labor_entries(shop_id,repair_order_id);
CREATE TABLE public.part_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 repair_order_id uuid NOT NULL REFERENCES repair_orders(id), title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 sku text, quantity numeric(10,2) NOT NULL CHECK(quantity>0), vendor_id uuid REFERENCES parts_vendors(id),
 state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','ordered','backordered','received','returned','cancelled')),
 eta timestamptz, unit_cost_cents bigint CHECK(unit_cost_cents>=0), note text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX parts_queue ON part_requests(shop_id,state,eta);
CREATE TABLE public.followups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 repair_order_id uuid NOT NULL REFERENCES repair_orders(id), title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 kind text NOT NULL CHECK(kind IN ('approval','parts','maintenance','declined','feedback','link','general')),
 due_at timestamptz NOT NULL, completed_at timestamptz, note text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX followup_queue ON followups(shop_id,due_at) WHERE completed_at IS NULL;
CREATE TABLE public.appointments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 repair_order_id uuid REFERENCES repair_orders(id), title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 phone text NOT NULL CHECK(length(phone) BETWEEN 5 AND 30), kind text NOT NULL CHECK(kind IN ('service','collection')),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 bay_id uuid REFERENCES bays(id), state text NOT NULL DEFAULT 'booked' CHECK(state IN ('booked','arrived','cancelled','no_show','completed')),
 note text, created_at timestamptz NOT NULL DEFAULT now(), CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '12 hours')
);
CREATE INDEX appointment_calendar ON appointments(shop_id,starts_at,ends_at) WHERE state='booked';
CREATE TABLE public.service_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 repair_order_id uuid NOT NULL REFERENCES repair_orders(id), direction text NOT NULL CHECK(direction IN ('customer','shop','feedback')),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 2000), rating int CHECK(rating BETWEEN 1 AND 5),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversation_order ON service_conversations(shop_id,repair_order_id,created_at);
CREATE TABLE public.invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 repair_order_id uuid NOT NULL REFERENCES repair_orders(id), number text NOT NULL, currency text NOT NULL,
 lines jsonb NOT NULL, subtotal_cents bigint NOT NULL CHECK(subtotal_cents>=0), tax_cents bigint NOT NULL CHECK(tax_cents>=0),
 total_cents bigint NOT NULL CHECK(total_cents=subtotal_cents+tax_cents),
 state text NOT NULL DEFAULT 'issued' CHECK(state IN ('issued','void')), note text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(shop_id,number)
);
CREATE INDEX invoice_order ON invoices(shop_id,repair_order_id);
CREATE TABLE public.payment_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 invoice_id uuid NOT NULL REFERENCES invoices(id), kind text NOT NULL CHECK(kind IN ('payment','refund')),
 amount_cents bigint NOT NULL CHECK(amount_cents>0), method text NOT NULL CHECK(method IN ('cash','card','bank','upi','other')),
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 200),
 request_id uuid NOT NULL UNIQUE, recorded_by uuid NOT NULL REFERENCES profiles(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_invoice ON payment_records(shop_id,invoice_id);
CREATE TABLE public.branch_access (
 shop_id uuid NOT NULL REFERENCES shops(id), user_id uuid NOT NULL REFERENCES profiles(id), PRIMARY KEY(shop_id,user_id)
);
-- Explicit memberships, never customer-supplied tenant IDs.
INSERT INTO branch_access SELECT shop_id,user_id FROM user_roles WHERE role IN ('owner','mso_admin');
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['work_tasks','labor_entries','part_requests','followups','appointments','service_conversations','invoices','payment_records','branch_access'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
 EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
 IF t='branch_access' THEN
 EXECUTE 'CREATE POLICY branch_access_read ON branch_access FOR SELECT TO authenticated USING(user_id=auth.uid())';
 ELSE
 EXECUTE format('CREATE POLICY shop_read ON public.%I FOR SELECT TO authenticated USING(shop_id=(SELECT current_shop_id()) AND has_permission(%L))',t,
 CASE WHEN t IN ('invoices','payment_records') THEN 'reports.shop' ELSE 'board.view' END);
 END IF;
 END LOOP;
END $$;

-- Database and UI role maps stay aligned; configuration belongs to managers.
CREATE OR REPLACE FUNCTION public.role_permissions(_role public.app_role) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE _role
 WHEN 'advisor' THEN ARRAY['board.view','ro.create','ro.transition','ro.assign_bay','ro.archive','dvi.view','dvi.edit','dvi.send','qc.signoff','messages.view','messages.send','customers.consent','reports.shop']
 WHEN 'technician' THEN ARRAY['board.view','ro.transition','dvi.view','dvi.edit','qc.signoff']
 WHEN 'parts_specialist' THEN ARRAY['board.view','parts.manage','ro.transition']
 WHEN 'owner' THEN ARRAY['board.view','ro.create','ro.transition','ro.assign_bay','ro.archive','dvi.view','dvi.edit','dvi.send','qc.signoff','messages.view','messages.send','customers.consent','settings.shop','settings.pipeline','reports.shop','parts.manage','ro.reopen','staff.manage']
 WHEN 'mso_admin' THEN ARRAY['board.view','ro.create','ro.transition','ro.assign_bay','ro.archive','dvi.view','dvi.edit','dvi.send','qc.signoff','messages.view','messages.send','customers.consent','settings.shop','settings.pipeline','reports.shop','parts.manage','ro.reopen','staff.manage','reports.mso']
 END
$$;

-- Authorization drives the repair checklist. Completed tasks remain historical;
-- changed/revised scopes cannot inherit a prior version's unfinished work.
CREATE FUNCTION public.sync_approved_work() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.customer_authorized_at IS NOT NULL AND OLD.customer_authorized_at IS NULL THEN
 UPDATE work_tasks SET state='superseded',updated_at=now() WHERE repair_order_id=NEW.repair_order_id AND state NOT IN ('done','superseded');
 INSERT INTO work_tasks(shop_id,repair_order_id,dvi_item_id,title)
 SELECT NEW.shop_id,NEW.repair_order_id,id,title FROM dvi_items WHERE dvi_id=NEW.id AND customer_approved=true ON CONFLICT(dvi_item_id) DO NOTHING;
 UPDATE repair_orders SET qc_status='pending',row_version=row_version+1 WHERE id=NEW.repair_order_id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER approved_work AFTER UPDATE ON dvi_inspections FOR EACH ROW EXECUTE FUNCTION sync_approved_work();
-- Bootstrap only the latest authorized version; never infer consent from status.
INSERT INTO work_tasks(shop_id,repair_order_id,dvi_item_id,title)
 SELECT d.shop_id,d.repair_order_id,i.id,i.title FROM dvi_inspections d JOIN dvi_items i ON i.dvi_id=d.id
 WHERE d.customer_authorized_at IS NOT NULL AND i.customer_approved=true
 AND d.version=(SELECT max(version) FROM dvi_inspections WHERE repair_order_id=d.repair_order_id);

CREATE FUNCTION public.guard_work_completion() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE code text; d dvi_inspections%ROWTYPE;
BEGIN
 IF NEW.is_archived AND NOT OLD.is_archived AND EXISTS(SELECT 1 FROM labor_entries WHERE repair_order_id=NEW.id AND stopped_at IS NULL) THEN RAISE EXCEPTION 'LABOR_RUNNING' USING DETAIL='Stop running labor clocks before archiving'; END IF;
 IF NEW.current_status_id IS DISTINCT FROM OLD.current_status_id OR (NEW.qc_status='passed' AND OLD.qc_status<>'passed') THEN
 SELECT status_code INTO code FROM status_pipelines WHERE id=NEW.current_status_id;
 SELECT * INTO d FROM dvi_inspections WHERE repair_order_id=NEW.id ORDER BY version DESC LIMIT 1;
 IF code='IN_LABOR' AND NEW.current_status_id IS DISTINCT FROM OLD.current_status_id THEN
 IF d.id IS NULL OR d.customer_authorized_at IS NULL OR d.advisor_acknowledged_at IS NULL
 OR NOT EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id AND customer_approved=true) THEN
 RAISE EXCEPTION 'WORK_NOT_AUTHORIZED' USING DETAIL='Publish an estimate, obtain approval for at least one repair, and acknowledge the customer decisions before starting labor'; END IF;
 END IF;
 IF NEW.qc_status='passed' OR code='QUALITY_CONTROL' THEN
 IF EXISTS(SELECT 1 FROM work_tasks WHERE repair_order_id=NEW.id AND state NOT IN ('done','superseded')) THEN
 RAISE EXCEPTION 'WORK_INCOMPLETE' USING DETAIL='Complete all approved repair tasks before quality control'; END IF;
 IF EXISTS(SELECT 1 FROM labor_entries WHERE repair_order_id=NEW.id AND stopped_at IS NULL) THEN
 RAISE EXCEPTION 'LABOR_RUNNING' USING DETAIL='Stop the active labor clock before quality control'; END IF;
 END IF;
 END IF;
 -- Reopened work requires a fresh QC outcome.
 IF NEW.current_status_id IS DISTINCT FROM OLD.current_status_id
 AND EXISTS(SELECT 1 FROM status_pipelines WHERE id=OLD.current_status_id AND is_terminal)
 AND NOT EXISTS(SELECT 1 FROM status_pipelines WHERE id=NEW.current_status_id AND is_terminal) THEN NEW.qc_status:='pending'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER work_completion BEFORE UPDATE ON repair_orders FOR EACH ROW EXECUTE FUNCTION guard_work_completion();

CREATE FUNCTION public.operations_action(p_action text,p_order uuid DEFAULT NULL,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
#variable_conflict use_column
<<workflow>>
DECLARE s uuid:=require_permission('board.view'); o repair_orders%ROWTYPE; d dvi_inspections%ROWTYPE;
 t work_tasks%ROWTYPE; r part_requests%ROWTYPE; a appointments%ROWTYPE; inv invoices%ROWTYPE;
 id uuid; result jsonb:='{}'; row_item jsonb; subtotal bigint:=0; amount bigint; balance bigint; net bigint; state text; target uuid;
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
 INSERT INTO appointments(shop_id,repair_order_id,title,phone,kind,starts_at,ends_at,bay_id,note)
 VALUES(s,o.id,btrim(p_data->>'title'),p_data->>'phone',p_data->>'kind',(p_data->>'startsAt')::timestamptz,(p_data->>'endsAt')::timestamptz,target,left(p_data->>'note',1000));
 ELSE UPDATE appointments SET starts_at=(p_data->>'startsAt')::timestamptz,ends_at=(p_data->>'endsAt')::timestamptz,bay_id=target WHERE appointments.id=workflow.id; END IF;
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
REVOKE ALL ON FUNCTION public.operations_action(text,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.operations_action(text,uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sync_approved_work(),public.guard_work_completion() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.available_branches() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) ORDER BY s.name),'[]')
 FROM shops s WHERE s.id=current_shop_id() OR (EXISTS(SELECT 1 FROM profiles WHERE id=auth.uid() AND is_active)
 AND EXISTS(SELECT 1 FROM branch_access WHERE user_id=auth.uid() AND shop_id=s.id))
$$;
CREATE FUNCTION public.manage_branch(p_name text DEFAULT NULL,p_shop uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s uuid:=require_permission('staff.manage'); branch uuid; tenant uuid;
BEGIN
 -- A profile lock serializes switching/creating and closes permission races.
 PERFORM 1 FROM profiles WHERE id=auth.uid() FOR UPDATE;
 IF p_shop IS NOT NULL THEN
 IF NOT EXISTS(SELECT 1 FROM branch_access WHERE user_id=auth.uid() AND shop_id=p_shop) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 branch:=p_shop;
 ELSE
 IF length(btrim(coalesce(p_name,''))) NOT BETWEEN 2 AND 100 THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 SELECT tenant_id INTO tenant FROM shops WHERE id=s;
 INSERT INTO shops(tenant_id,name,subdomain,timezone,country_code,currency_code,locale,distance_unit)
 SELECT tenant,btrim(p_name),'branch-'||replace(gen_random_uuid()::text,'-',''),timezone,country_code,currency_code,locale,distance_unit FROM shops WHERE id=s RETURNING id INTO branch;
 PERFORM seed_shop(branch,false);
 INSERT INTO branch_access(shop_id,user_id) VALUES(s,auth.uid()),(branch,auth.uid()) ON CONFLICT DO NOTHING;
 END IF;
 IF EXISTS(SELECT 1 FROM labor_entries WHERE user_id=auth.uid() AND stopped_at IS NULL) THEN RAISE EXCEPTION 'LABOR_RUNNING' USING DETAIL='Stop your labor clock before switching branches'; END IF;
 UPDATE profiles SET shop_id=branch WHERE id=auth.uid();
 UPDATE user_roles SET shop_id=branch,role='mso_admin' WHERE user_id=auth.uid();
 INSERT INTO audit_events(shop_id,user_id,event_type,payload) VALUES(branch,auth.uid(),'BRANCH_SELECTED',jsonb_build_object('fromShop',s));
 RETURN branch;
END $$;
REVOKE ALL ON FUNCTION public.available_branches(),public.manage_branch(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.available_branches(),public.manage_branch(text,uuid) TO authenticated;

CREATE FUNCTION public.operations_report(p_all_branches boolean DEFAULT false,p_days int DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE s uuid:=require_permission('reports.shop'); allowed uuid[]; since timestamptz:=now()-make_interval(days=>least(greatest(p_days,1),365)); result jsonb;
BEGIN
 IF p_all_branches THEN
 PERFORM require_permission('reports.mso');
 SELECT array_agg(shop_id) INTO allowed FROM branch_access WHERE user_id=auth.uid();
 ELSE allowed:=ARRAY[s]; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'currency',b.currency_code,
 'active',(SELECT count(*) FROM repair_orders WHERE shop_id=b.id AND NOT is_archived AND current_status_id NOT IN (SELECT id FROM status_pipelines WHERE is_terminal)),
 'overdue',(SELECT count(*) FROM repair_orders r JOIN status_pipelines st ON st.id=r.current_status_id WHERE r.shop_id=b.id AND NOT r.is_archived AND NOT st.is_terminal AND eta_due_at<now()),
 'avgCycleHours',(SELECT round(avg(extract(epoch FROM (r.status_updated_at-r.created_at))/3600)::numeric,1) FROM repair_orders r JOIN status_pipelines st ON st.id=r.current_status_id WHERE r.shop_id=b.id AND st.is_terminal AND r.status_updated_at>=since),
 'published',(SELECT count(*) FROM dvi_inspections WHERE shop_id=b.id AND sent_at>=since),
 'decided',(SELECT count(*) FROM dvi_inspections WHERE shop_id=b.id AND sent_at>=since AND customer_authorized_at IS NOT NULL),
 'recommendedItems',(SELECT count(*) FROM dvi_items i JOIN dvi_inspections di ON di.id=i.dvi_id WHERE di.shop_id=b.id AND di.sent_at>=since AND i.condition<>'green'),
 'approvedItems',(SELECT count(*) FROM dvi_items i JOIN dvi_inspections di ON di.id=i.dvi_id WHERE di.shop_id=b.id AND di.sent_at>=since AND i.customer_approved=true),
 'approvedCents',(SELECT coalesce(sum(round(i.estimated_cost*100)),0) FROM dvi_items i JOIN dvi_inspections d ON d.id=i.dvi_id WHERE d.shop_id=b.id AND d.customer_authorized_at>=since AND i.customer_approved=true AND d.version=(SELECT max(version) FROM dvi_inspections WHERE repair_order_id=d.repair_order_id)),
 'bays',(SELECT count(*) FROM bays WHERE shop_id=b.id),
 'occupiedBays',(SELECT count(DISTINCT bay_id) FROM repair_orders r JOIN status_pipelines st ON st.id=r.current_status_id WHERE r.shop_id=b.id AND NOT r.is_archived AND NOT st.is_terminal),
 'laborHours',(SELECT round((coalesce(sum(extract(epoch FROM (coalesce(stopped_at,now())-greatest(started_at,since)))),0)/3600)::numeric,1) FROM labor_entries WHERE shop_id=b.id AND coalesce(stopped_at,now())>=since),
 'invoicedCents',(SELECT coalesce(sum(total_cents),0) FROM invoices WHERE shop_id=b.id AND state='issued' AND created_at>=since),
 'netPaymentsCents',(SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_cents ELSE -amount_cents END),0) FROM payment_records WHERE shop_id=b.id AND created_at>=since),
 'workload',(SELECT coalesce(jsonb_agg(x),'[]') FROM (SELECT p.id,concat_ws(' ',p.first_name,p.last_name) AS name,count(r.id) AS orders,(SELECT round((coalesce(sum(extract(epoch FROM (coalesce(le.stopped_at,now())-greatest(le.started_at,since)))),0)/3600)::numeric,1) FROM labor_entries le WHERE le.user_id=p.id AND le.shop_id=b.id AND coalesce(le.stopped_at,now())>=since) AS "laborHours" FROM profiles p LEFT JOIN repair_orders r ON r.assigned_technician_id=p.id AND NOT r.is_archived AND r.current_status_id NOT IN (SELECT id FROM status_pipelines WHERE is_terminal) WHERE p.shop_id=b.id AND p.is_active GROUP BY p.id HAVING count(r.id)>0 OR EXISTS(SELECT 1 FROM labor_entries le WHERE le.user_id=p.id AND le.shop_id=b.id AND coalesce(le.stopped_at,now())>=since)) x)
 ) ORDER BY b.name),'[]') INTO result FROM shops b WHERE b.id=ANY(allowed);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.operations_report(boolean,int) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.operations_report(boolean,int) TO authenticated;

-- Public customer operations are service-role only and token scoped. A service
-- link grants this service record, never all vehicles belonging to a customer.
CREATE FUNCTION public.portal_conversation(p_token text,p_body text DEFAULT NULL,p_rating int DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE order_id uuid:=portal_order(p_token); o repair_orders%ROWTYPE;
BEGIN
 IF order_id IS NULL THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 SELECT * INTO o FROM repair_orders WHERE id=order_id FOR UPDATE;
 IF portal_order(p_token) IS DISTINCT FROM o.id THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 IF p_body IS NOT NULL THEN
 IF p_rating IS NOT NULL AND NOT EXISTS(SELECT 1 FROM status_pipelines WHERE id=o.current_status_id AND is_terminal) THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Feedback is available after completion'; END IF;
 INSERT INTO service_conversations(shop_id,repair_order_id,direction,body,rating) VALUES(o.shop_id,o.id,CASE WHEN p_rating IS NULL THEN 'customer' ELSE 'feedback' END,btrim(p_body),p_rating);
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'body',body,'direction',direction,'rating',rating,'createdAt',created_at) ORDER BY created_at),'[]') FROM service_conversations WHERE repair_order_id=o.id);
END $$;
CREATE FUNCTION public.request_replacement_link(p_token text,p_phone text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,extensions AS $$
DECLARE o repair_orders%ROWTYPE;
BEGIN
 -- A generic response is returned whether or not both credentials match.
 SELECT r.* INTO o FROM repair_orders r JOIN customers c ON c.id=r.customer_id
 WHERE c.phone_mobile=p_phone AND r.id IN (
 SELECT repair_order_id FROM service_links WHERE token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
 UNION SELECT repair_order_id FROM dvi_inspections WHERE access_token_hash=encode(extensions.digest(p_token,'sha256'),'hex')) LIMIT 1 FOR UPDATE OF r;
 IF o.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM followups WHERE repair_order_id=o.id AND kind='link' AND completed_at IS NULL) THEN
 INSERT INTO followups(shop_id,repair_order_id,title,kind,due_at) VALUES(o.shop_id,o.id,'Customer requested a replacement service link','link',now()); END IF;
END $$;
REVOKE ALL ON FUNCTION public.portal_conversation(text,text,int),public.request_replacement_link(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_conversation(text,text,int),public.request_replacement_link(text,text) TO service_role;

-- Shop follow-up work is created on publication. It is a reminder to contact,
-- never a fabricated outgoing message or delivery receipt.
CREATE FUNCTION public.schedule_estimate_followup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.sent_at IS NOT NULL AND OLD.sent_at IS NULL THEN
 INSERT INTO followups(shop_id,repair_order_id,title,kind,due_at) VALUES(NEW.shop_id,NEW.repair_order_id,'Follow up on estimate version '||NEW.version,'approval',now()+interval '1 day'); END IF;
 IF NEW.customer_authorized_at IS NOT NULL AND OLD.customer_authorized_at IS NULL THEN
 UPDATE followups SET completed_at=now() WHERE repair_order_id=NEW.repair_order_id AND kind='approval' AND completed_at IS NULL;
 IF EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=NEW.id AND customer_approved=false) THEN
 INSERT INTO followups(shop_id,repair_order_id,title,kind,due_at) VALUES(NEW.shop_id,NEW.repair_order_id,'Review declined recommendations from version '||NEW.version,'declined',now()+interval '30 days'); END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER estimate_followup AFTER UPDATE ON dvi_inspections FOR EACH ROW EXECUTE FUNCTION schedule_estimate_followup();
REVOKE ALL ON FUNCTION public.schedule_estimate_followup() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inv staff_invites%ROWTYPE;
  v_tenant uuid; v_shop uuid;
  v_full text := coalesce(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '');
  v_first text := coalesce(NEW.raw_user_meta_data->>'first_name', split_part(v_full, ' ', 1), '');
  v_last text := coalesce(NEW.raw_user_meta_data->>'last_name', nullif(substr(v_full, length(split_part(v_full, ' ', 1)) + 2), ''), '');
  v_shop_name text := coalesce(nullif(trim(NEW.raw_user_meta_data->>'shop_name'), ''), 'My Repair Shop');
BEGIN
  SELECT * INTO v_inv FROM staff_invites WHERE lower(email) = lower(NEW.email) LIMIT 1;
  IF FOUND THEN
    INSERT INTO profiles (id, shop_id, email, first_name, last_name)
      VALUES (NEW.id, v_inv.shop_id, NEW.email, coalesce(nullif(v_inv.first_name, ''), v_first), coalesce(nullif(v_inv.last_name, ''), v_last));
    INSERT INTO user_roles (user_id, shop_id, role) VALUES (NEW.id, v_inv.shop_id, v_inv.role);
    DELETE FROM staff_invites WHERE id = v_inv.id;
    RETURN NEW;
  END IF;

  -- Customer accounts have no staff profile or shop membership. Verified email
  -- is checked separately for each customer-history read and service link.
  IF NEW.raw_user_meta_data->>'account_kind' = 'customer' THEN RETURN NEW; END IF;

  INSERT INTO tenants (name) VALUES (v_shop_name) RETURNING id INTO v_tenant;
  INSERT INTO shops (tenant_id, name, subdomain)
    VALUES (v_tenant, v_shop_name, 'shop-' || substr(replace(NEW.id::text, '-', ''), 1, 12))
    RETURNING id INTO v_shop;
  INSERT INTO profiles (id, shop_id, email, first_name, last_name)
    VALUES (NEW.id, v_shop, NEW.email, v_first, v_last);
  INSERT INTO user_roles (user_id, shop_id, role) VALUES (NEW.id, v_shop, 'owner');

  -- Keep the seeded pipeline, bays, vendors, DVI template, and RO sequence,
  -- but do not insert fabricated customers, vehicles, or repair orders.
  PERFORM public.seed_shop(v_shop, false);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.customer_services(p_order uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,extensions AS $$
<<customer_scope>>
DECLARE email text; token text; o repair_orders%ROWTYPE;
BEGIN
 SELECT lower(u.email) INTO email FROM auth.users u WHERE u.id=auth.uid() AND (to_jsonb(u)->>'email_confirmed_at') IS NOT NULL;
 IF email IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING DETAIL='Verify your account email to view your service history'; END IF;
 IF p_order IS NOT NULL THEN
 SELECT r.* INTO o FROM repair_orders r JOIN customers c ON c.id=r.customer_id AND c.shop_id=r.shop_id
 WHERE r.id=p_order AND lower(c.email)=customer_scope.email FOR UPDATE OF r;
 IF o.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 token:=translate(encode(extensions.gen_random_bytes(32),'base64'),'+/=','-_');
 INSERT INTO service_links(shop_id,repair_order_id,token_hash) VALUES(o.shop_id,o.id,encode(extensions.digest(token,'sha256'),'hex'));
 RETURN jsonb_build_object('token',token);
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(x ORDER BY x."createdAt" DESC),'[]') FROM (
 SELECT r.id,r.ro_number AS "roNumber",concat_ws(' ',v.year,v.make,v.model) AS vehicle,v.license_plate AS plate,
 s.name AS shop,st.label AS status,r.created_at AS "createdAt"
 FROM repair_orders r JOIN customers c ON c.id=r.customer_id AND c.shop_id=r.shop_id
 JOIN vehicles v ON v.id=r.vehicle_id AND v.shop_id=r.shop_id JOIN shops s ON s.id=r.shop_id
 JOIN status_pipelines st ON st.id=r.current_status_id
 WHERE lower(c.email)=customer_scope.email) x);
END $$;
REVOKE ALL ON FUNCTION public.customer_services(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.customer_services(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.consume_api_rate_limit(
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
    IF p_bucket IS NULL OR p_bucket NOT IN ('portal_read', 'portal_authorize', 'whatsapp_webhook', 'portal_workflow')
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
REVOKE EXECUTE ON FUNCTION public.consume_api_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_api_rate_limit(text, text, integer, integer) TO service_role;

-- A real submit/review boundary; draft edits invalidate both handoffs.
ALTER TABLE public.dvi_inspections ADD COLUMN reviewed_at timestamptz;
ALTER TABLE public.dvi_inspections ADD COLUMN reviewed_by uuid REFERENCES profiles(id);
CREATE FUNCTION public.invalidate_inspection_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE inspection uuid;
BEGIN
 IF TG_TABLE_NAME='dvi_items' THEN inspection:=coalesce(NEW.dvi_id,OLD.dvi_id);
 ELSE SELECT dvi_id INTO inspection FROM dvi_items WHERE id=coalesce(NEW.dvi_item_id,OLD.dvi_item_id); END IF;
 UPDATE dvi_inspections SET submitted_at=NULL,reviewed_at=NULL,reviewed_by=NULL WHERE id=inspection AND sent_at IS NULL AND (submitted_at IS NOT NULL OR reviewed_at IS NOT NULL);
 RETURN coalesce(NEW,OLD);
END $$;
CREATE TRIGGER finding_review_changed AFTER INSERT OR UPDATE OR DELETE ON dvi_items FOR EACH ROW EXECUTE FUNCTION invalidate_inspection_review();
CREATE TRIGGER media_review_changed AFTER INSERT OR UPDATE OR DELETE ON dvi_media FOR EACH ROW EXECUTE FUNCTION invalidate_inspection_review();
REVOKE ALL ON FUNCTION public.invalidate_inspection_review() FROM PUBLIC,anon,authenticated;
ALTER FUNCTION public.dvi_send(uuid) RENAME TO dvi_send_before_review;
REVOKE ALL ON FUNCTION public.dvi_send_before_review(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.dvi_send(p_dvi uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s uuid:=require_permission('dvi.send'); d dvi_inspections%ROWTYPE;
BEGIN
 SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi AND shop_id=s;
 IF d.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM 1 FROM repair_orders WHERE id=d.repair_order_id FOR UPDATE;
 SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi FOR UPDATE;
 IF d.sent_at IS NULL AND (d.submitted_at IS NULL OR d.reviewed_at IS NULL) THEN RAISE EXCEPTION 'REVIEW_REQUIRED' USING DETAIL='Submit the inspection and record advisor review before publishing'; END IF;
 RETURN dvi_send_before_review(p_dvi);
END $$;
REVOKE ALL ON FUNCTION public.dvi_send(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dvi_send(uuid) TO authenticated;
ALTER TABLE public.shops ALTER COLUMN feature_flags SET DEFAULT '{"require_dvi":true,"whatsapp_milestones":true,"appointment_capacity":4}';

ALTER TABLE public.part_requests ADD COLUMN purchase_order text;
CREATE TABLE public.stock_movements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES shops(id),
 sku text NOT NULL CHECK(length(btrim(sku)) BETWEEN 1 AND 100), title text NOT NULL,
 quantity numeric(10,2) NOT NULL CHECK(quantity<>0), part_request_id uuid REFERENCES part_requests(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_by_sku ON stock_movements(shop_id,sku);
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stock_movements FROM PUBLIC,anon,authenticated;
GRANT SELECT ON stock_movements TO authenticated;
CREATE POLICY stock_read ON stock_movements FOR SELECT TO authenticated USING(shop_id=current_shop_id() AND has_permission('parts.manage'));
CREATE FUNCTION public.record_parts_stock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.state='ordered' AND OLD.state='requested' THEN NEW.purchase_order:='PO-'||upper(substr(replace(NEW.id::text,'-',''),1,12)); END IF;
 IF nullif(btrim(NEW.sku),'') IS NOT NULL AND ((NEW.state='received' AND OLD.state<>'received') OR (NEW.state='returned' AND OLD.state='received')) THEN
 INSERT INTO stock_movements(shop_id,sku,title,quantity,part_request_id,reason) VALUES(NEW.shop_id,NEW.sku,NEW.title,CASE WHEN NEW.state='returned' THEN -NEW.quantity ELSE NEW.quantity END,NEW.id,CASE WHEN NEW.state='returned' THEN 'Return to supplier' ELSE 'Parts received' END);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER parts_stock BEFORE UPDATE ON part_requests FOR EACH ROW EXECUTE FUNCTION record_parts_stock();
REVOKE ALL ON FUNCTION public.record_parts_stock() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.portal_collection(p_token text,p_start timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE order_id uuid:=portal_order(p_token); o repair_orders%ROWTYPE; shop shops%ROWTYPE; slots jsonb; chosen boolean;
BEGIN
 IF order_id IS NULL THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 SELECT * INTO o FROM repair_orders WHERE id=order_id FOR UPDATE;
 IF portal_order(p_token) IS DISTINCT FROM o.id THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 SELECT * INTO shop FROM shops WHERE id=o.shop_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM status_pipelines WHERE id=o.current_status_id AND is_terminal) THEN RETURN jsonb_build_object('slots','[]'::jsonb,'booking',NULL); END IF;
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
CREATE FUNCTION public.portal_billing(p_token text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE order_id uuid:=portal_order(p_token);
BEGIN
 IF order_id IS NULL THEN RAISE EXCEPTION 'PORTAL_LINK_INVALID'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'number',i.number,'currency',i.currency,'lines',i.lines,'taxCents',i.tax_cents,'totalCents',i.total_cents,'note',i.note,
 'collectedCents',(SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_cents ELSE -amount_cents END),0) FROM payment_records WHERE invoice_id=i.id)) ORDER BY i.created_at),'[]') FROM invoices i WHERE repair_order_id=order_id AND state='issued');
END $$;
REVOKE ALL ON FUNCTION public.portal_collection(text,timestamptz),public.portal_billing(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_collection(text,timestamptz),public.portal_billing(text) TO service_role;

CREATE FUNCTION public.guard_schedule_settings() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE capacity int:=coalesce((NEW.feature_flags->>'appointment_capacity')::int,4);
 opening int:=coalesce((NEW.feature_flags->>'opening_hour')::int,9); closing int:=coalesce((NEW.feature_flags->>'closing_hour')::int,18);
BEGIN
 IF capacity NOT BETWEEN 1 AND 100 OR opening NOT BETWEEN 0 AND 23 OR closing NOT BETWEEN 1 AND 24 OR opening>=closing THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Set capacity 1–100 and valid opening/closing hours'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER schedule_settings BEFORE INSERT OR UPDATE OF feature_flags ON shops FOR EACH ROW EXECUTE FUNCTION guard_schedule_settings();
REVOKE ALL ON FUNCTION public.guard_schedule_settings() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.schedule_service_feedback() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.current_status_id IS DISTINCT FROM OLD.current_status_id AND EXISTS(SELECT 1 FROM status_pipelines WHERE id=NEW.current_status_id AND is_terminal)
 AND NOT EXISTS(SELECT 1 FROM followups WHERE repair_order_id=NEW.id AND kind='feedback' AND completed_at IS NULL) THEN
 INSERT INTO followups(shop_id,repair_order_id,title,kind,due_at) VALUES(NEW.shop_id,NEW.id,'Ask about the completed service','feedback',now()+interval '1 day'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER completed_feedback AFTER UPDATE ON repair_orders FOR EACH ROW EXECUTE FUNCTION schedule_service_feedback();
REVOKE ALL ON FUNCTION public.schedule_service_feedback() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.guard_issued_invoice_totals() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE bill invoices%ROWTYPE;
BEGIN
 IF NEW.invoiced_total_cents IS DISTINCT FROM OLD.invoiced_total_cents OR NEW.totals_currency IS DISTINCT FROM OLD.totals_currency THEN
 SELECT * INTO bill FROM invoices WHERE repair_order_id=NEW.id AND state='issued';
 IF bill.id IS NOT NULL AND (NEW.invoiced_total_cents IS DISTINCT FROM bill.total_cents OR NEW.totals_currency IS DISTINCT FROM bill.currency) THEN
 RAISE EXCEPTION 'INVOICE_LOCKED' USING DETAIL='Issued invoice totals are immutable. Refund and void the invoice before issuing a corrected one'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER issued_invoice_totals BEFORE UPDATE ON repair_orders FOR EACH ROW EXECUTE FUNCTION guard_issued_invoice_totals();
REVOKE ALL ON FUNCTION public.guard_issued_invoice_totals() FROM PUBLIC,anon,authenticated;

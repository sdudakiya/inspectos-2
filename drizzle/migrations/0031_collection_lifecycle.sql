-- Keep the existing appointment history. Do not silently cancel duplicate bookings.
-- The shop lock is shared by both staff and customer booking RPCs.
CREATE FUNCTION shop_admin.guard_handover() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.kind<>'collection' OR NEW.state IN ('no_show','cancelled') THEN RETURN NEW; END IF;
 PERFORM 1 FROM shops WHERE id=NEW.shop_id FOR UPDATE;
 IF EXISTS(SELECT FROM appointments WHERE repair_order_id=NEW.repair_order_id AND kind='collection'
           AND id<>NEW.id AND state='completed') THEN RAISE EXCEPTION 'ALREADY_COLLECTED'; END IF;
 IF EXISTS(SELECT FROM appointments WHERE repair_order_id=NEW.repair_order_id AND kind='collection'
           AND id<>NEW.id AND state IN ('arrived','booked')) THEN RAISE EXCEPTION 'PICKUP_EXISTS'; END IF;
 IF NEW.state='completed' THEN
   IF TG_OP='INSERT' OR OLD.state<>'arrived' THEN RAISE EXCEPTION 'ARRIVAL_REQUIRED'; END IF;
   IF NOT EXISTS(SELECT FROM repair_orders r JOIN status_pipelines s ON s.id=r.current_status_id
       WHERE r.id=NEW.repair_order_id AND r.shop_id=NEW.shop_id AND s.is_terminal AND r.qc_status<>'failed')
   THEN RAISE EXCEPTION 'ORDER_NOT_READY'; END IF;
   NEW.collected_at:=clock_timestamp();
   NEW.collected_by:=auth.uid();
 END IF;
 RETURN NEW;
END $$;
ALTER TABLE public.appointments ADD COLUMN collected_at timestamptz, ADD COLUMN collected_by uuid REFERENCES public.profiles(id);
CREATE TRIGGER enforce_collection BEFORE INSERT OR UPDATE ON public.appointments
 FOR EACH ROW EXECUTE FUNCTION shop_admin.guard_handover();
CREATE INDEX collection_by_order ON public.appointments(repair_order_id,state) WHERE kind='collection';

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.portal_collection(p_token text,p_start timestamptz DEFAULT NULL) RETURNS jsonb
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
 IF EXISTS(SELECT FROM appointments WHERE repair_order_id=o.id AND kind='collection' AND state='completed') THEN
   IF p_start IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_COLLECTED'; END IF;
   RETURN jsonb_build_object('slots','[]'::jsonb,'booking',NULL,'collected',true);
 END IF;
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

CREATE TABLE shop_admin.offline_checkin_receipts (
 shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 repair_order_id uuid NOT NULL REFERENCES public.repair_orders(id) ON DELETE CASCADE
   DEFERRABLE INITIALLY DEFERRED,
 payload_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(shop_id,user_id,request_id)
);
REVOKE ALL ON shop_admin.offline_checkin_receipts FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE FUNCTION public.checkin_order_idempotent(p_request_id uuid,p_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE s uuid:=require_permission('ro.create'); prior shop_admin.offline_checkin_receipts%ROWTYPE; result uuid; payload_hash text;
 customer jsonb; vehicle jsonb;
BEGIN
 IF p_request_id IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_data->'customer') IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_data->'vehicle') IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 customer:=p_data->'customer'; vehicle:=p_data->'vehicle';
 IF octet_length(p_data::text)>10000 THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 IF customer->>'id' IS NULL AND (
   length(btrim(coalesce(customer->>'firstName',''))) NOT BETWEEN 1 AND 100 OR
   length(btrim(coalesce(customer->>'lastName',''))) NOT BETWEEN 1 AND 100 OR
   length(coalesce(customer->>'phoneMobile','')) NOT BETWEEN 1 AND 20 OR
   (coalesce(customer->>'email','')<>'' AND (length(customer->>'email')>255 OR customer->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'))
 ) THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 IF customer ? 'whatsappOptIn' AND jsonb_typeof(customer->'whatsappOptIn') IS DISTINCT FROM 'boolean' THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 IF vehicle->>'id' IS NULL AND (
   coalesce(vehicle->>'year','') !~ '^[0-9]{4}$' OR CASE WHEN vehicle->>'year' ~ '^[0-9]{4}$' THEN (vehicle->>'year')::int NOT BETWEEN 1900 AND 2100 ELSE true END OR
   length(btrim(coalesce(vehicle->>'make',''))) NOT BETWEEN 1 AND 100 OR
   length(btrim(coalesce(vehicle->>'model',''))) NOT BETWEEN 1 AND 100
 ) THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 IF length(coalesce(vehicle->>'vin',''))>17 OR length(coalesce(vehicle->>'licensePlate',''))>20 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 IF nullif(vehicle->>'odometerIn','') IS NOT NULL AND (vehicle->>'odometerIn' !~ '^[0-9]+$' OR CASE WHEN vehicle->>'odometerIn' ~ '^[0-9]+$' THEN (vehicle->>'odometerIn')::bigint NOT BETWEEN 0 AND 2147483647 ELSE true END) THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 IF coalesce(p_data->>'waitType','dropoff') NOT IN ('waiting','dropoff','shuttle','loaner','tow') OR
    length(coalesce(p_data->>'concern',''))>2000 OR length(coalesce(p_data->>'keytag',''))>50 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 IF nullif(p_data->>'etaMinutes','') IS NOT NULL AND (p_data->>'etaMinutes' !~ '^[0-9]+$' OR CASE WHEN p_data->>'etaMinutes' ~ '^[0-9]+$' THEN (p_data->>'etaMinutes')::int<0 ELSE true END) THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 payload_hash:=encode(extensions.digest(convert_to(p_data::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text||':'||auth.uid()::text||':'||p_request_id::text,0));
 SELECT * INTO prior FROM shop_admin.offline_checkin_receipts
  WHERE shop_id=s AND user_id=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF prior.payload_hash IS DISTINCT FROM payload_hash THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This check-in request ID was already used with different details.';
   END IF;
   RETURN prior.repair_order_id;
 END IF;
 result:=quick_add_order(p_data);
 INSERT INTO shop_admin.offline_checkin_receipts(shop_id,user_id,request_id,repair_order_id,payload_hash)
  VALUES(s,auth.uid(),p_request_id,result,payload_hash);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.checkin_order_idempotent(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.checkin_order_idempotent(uuid,jsonb) TO authenticated;
--> statement-breakpoint

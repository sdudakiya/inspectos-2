CREATE TABLE shop_admin.appointment_booking_receipts (
 shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 appointment_id uuid NOT NULL UNIQUE REFERENCES public.appointments(id) ON DELETE CASCADE
   DEFERRABLE INITIALLY DEFERRED,
 payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(shop_id,user_id,request_id)
);
REVOKE ALL ON shop_admin.appointment_booking_receipts FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE FUNCTION shop_admin.appointment_booking_payload(p_order uuid,p_data jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=public AS $$
 SELECT jsonb_build_object(
   'repairOrderId',p_order,
   'customerId',nullif(p_data->>'customerId','')::uuid,
   'vehicleId',nullif(p_data->>'vehicleId','')::uuid,
   'title',btrim(p_data->>'title'),
   'phone',p_data->>'phone',
   'kind',p_data->>'kind',
   'startsAtEpoch',extract(epoch FROM (p_data->>'startsAt')::timestamptz),
   'endsAtEpoch',extract(epoch FROM (p_data->>'endsAt')::timestamptz),
   'promisedPickupAt',CASE WHEN nullif(p_data->>'promisedPickupAt','') IS NOT NULL
     THEN extract(epoch FROM (p_data->>'promisedPickupAt')::timestamptz) END,
   'bayId',nullif(p_data->>'bayId','')::uuid,
   'note',left(p_data->>'note',1000)
 )
$$;
REVOKE ALL ON FUNCTION shop_admin.appointment_booking_payload(uuid,jsonb) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE FUNCTION public.capture_appointment_booking_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE request_text text:=nullif(current_setting('claritauto.appointment_request_id',true),'');
 v_request_id uuid; request_user uuid:=auth.uid(); receipt shop_admin.appointment_booking_receipts%ROWTYPE;
 payload jsonb;
BEGIN
 IF request_text IS NULL THEN RETURN NEW; END IF;
 IF request_user IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
 v_request_id:=request_text::uuid;
 payload:=jsonb_build_object(
   'repairOrderId',NEW.repair_order_id,'customerId',NEW.customer_id,'vehicleId',NEW.vehicle_id,
   'title',btrim(NEW.title),'phone',NEW.phone,'kind',NEW.kind,
   'startsAtEpoch',extract(epoch FROM NEW.starts_at),'endsAtEpoch',extract(epoch FROM NEW.ends_at),
   'promisedPickupAt',extract(epoch FROM NEW.promised_pickup_at),'bayId',NEW.bay_id,
   'note',left(NEW.note,1000)
 );
 PERFORM pg_advisory_xact_lock(hashtextextended(
   NEW.shop_id::text||':'||request_user::text||':'||v_request_id::text,0
 ));
 SELECT * INTO receipt FROM shop_admin.appointment_booking_receipts r
  WHERE r.shop_id=NEW.shop_id AND r.user_id=request_user AND r.request_id=v_request_id FOR UPDATE;
 IF FOUND THEN
   IF receipt.payload IS DISTINCT FROM payload THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This booking request ID was already used with different details.';
   END IF;
   RETURN NULL;
 END IF;
 INSERT INTO shop_admin.appointment_booking_receipts(shop_id,user_id,request_id,appointment_id,payload)
  VALUES(NEW.shop_id,request_user,v_request_id,NEW.id,payload);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.capture_appointment_booking_receipt() FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE TRIGGER capture_appointment_booking_receipt
BEFORE INSERT ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.capture_appointment_booking_receipt();
--> statement-breakpoint

CREATE FUNCTION public.book_appointment(
 p_request_id uuid,p_data jsonb,p_order uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE s uuid:=require_permission('ro.create'); payload jsonb; receipt shop_admin.appointment_booking_receipts%ROWTYPE;
 v_appointment_id uuid;
BEGIN
 IF p_request_id IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 payload:=shop_admin.appointment_booking_payload(p_order,p_data);
 PERFORM pg_advisory_xact_lock(hashtextextended(
   s::text||':'||auth.uid()::text||':'||p_request_id::text,0
 ));
 SELECT * INTO receipt FROM shop_admin.appointment_booking_receipts
  WHERE shop_id=s AND user_id=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF receipt.payload IS DISTINCT FROM payload THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This booking request ID was already used with different details.';
   END IF;
   RETURN receipt.appointment_id;
 END IF;
 PERFORM set_config('claritauto.appointment_request_id',p_request_id::text,true);
 PERFORM operations_action('appointment',p_order,p_data);
 SELECT r.appointment_id INTO v_appointment_id FROM shop_admin.appointment_booking_receipts r
  WHERE r.shop_id=s AND r.user_id=auth.uid() AND r.request_id=p_request_id;
 IF v_appointment_id IS NULL THEN RAISE EXCEPTION 'APPOINTMENT_RECEIPT_MISSING'; END IF;
 RETURN v_appointment_id;
END $$;
REVOKE ALL ON FUNCTION public.book_appointment(uuid,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.book_appointment(uuid,jsonb,uuid) TO authenticated;
--> statement-breakpoint

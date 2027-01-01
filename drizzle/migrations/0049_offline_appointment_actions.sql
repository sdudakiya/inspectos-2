CREATE TABLE shop_admin.appointment_action_receipts (
 shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 appointment_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
 payload_hash text NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(shop_id,user_id,request_id)
);
REVOKE ALL ON shop_admin.appointment_action_receipts FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE FUNCTION public.appointment_action_idempotent(
 p_request_id uuid,p_appointment uuid,p_action text,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE s uuid:=require_permission('ro.create'); prior shop_admin.appointment_action_receipts%ROWTYPE;
 repair_order uuid; result jsonb; payload jsonb; payload_hash text;
BEGIN
 IF p_request_id IS NULL OR p_appointment IS NULL OR
    p_action NOT IN ('appointment','appointment_state') OR
    p_data IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>10000 OR
    p_data->>'id' IS DISTINCT FROM p_appointment::text THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Appointment action details are invalid.';
 END IF;
 payload:=jsonb_build_object('appointment',p_appointment,'action',p_action,'data',p_data);
 payload_hash:=encode(extensions.digest(convert_to(payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text||':'||auth.uid()::text||':'||p_request_id::text,0));
 SELECT * INTO prior FROM shop_admin.appointment_action_receipts
  WHERE shop_id=s AND user_id=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF prior.payload_hash IS DISTINCT FROM payload_hash THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This appointment action request ID was already used with different details.';
   END IF;
   RETURN prior.result;
 END IF;
 -- Match operations_action's shop-before-appointment lock order to avoid deadlocks.
 PERFORM 1 FROM public.shops WHERE id=s FOR UPDATE;
 SELECT repair_order_id INTO repair_order FROM public.appointments
  WHERE id=p_appointment AND shop_id=s FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 result:=public.operations_action(p_action,repair_order,p_data);
 INSERT INTO shop_admin.appointment_action_receipts(shop_id,user_id,request_id,appointment_id,payload_hash,result)
  VALUES(s,auth.uid(),p_request_id,p_appointment,payload_hash,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.appointment_action_idempotent(uuid,uuid,text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.appointment_action_idempotent(uuid,uuid,text,jsonb) TO authenticated;

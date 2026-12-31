CREATE TABLE shop_admin.offline_transition_receipts (
 shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 repair_order_id uuid NOT NULL REFERENCES public.repair_orders(id) ON DELETE CASCADE,
 payload_hash text NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(shop_id,user_id,request_id)
);
REVOKE ALL ON shop_admin.offline_transition_receipts FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE FUNCTION public.transition_order_idempotent(
 p_request_id uuid,p_order uuid,p_status uuid,p_expected_version int DEFAULT NULL,
 p_eta_minutes int DEFAULT NULL,p_parts_vendor uuid DEFAULT NULL,p_qc_signoff boolean DEFAULT false,
 p_notes text DEFAULT NULL,p_technician uuid DEFAULT NULL,p_bay uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE s uuid:=require_permission('ro.transition'); prior shop_admin.offline_transition_receipts%ROWTYPE;
 result jsonb; payload_hash text;
BEGIN
 IF p_request_id IS NULL OR p_order IS NULL OR p_status IS NULL OR
    (p_eta_minutes IS NOT NULL AND p_eta_minutes NOT BETWEEN 0 AND 43200) OR length(coalesce(p_notes,''))>1000 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED';
 END IF;
 IF octet_length(jsonb_build_object(
   'order',p_order,'status',p_status,'expectedVersion',p_expected_version,'etaMinutes',p_eta_minutes,
   'partsVendor',p_parts_vendor,'qcSignoff',p_qc_signoff,'notes',p_notes,'technician',p_technician,'bay',p_bay
 )::text)>10000 THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 payload_hash:=encode(extensions.digest(convert_to(jsonb_build_object(
   'order',p_order,'status',p_status,'expectedVersion',p_expected_version,'etaMinutes',p_eta_minutes,
   'partsVendor',p_parts_vendor,'qcSignoff',p_qc_signoff,'notes',p_notes,'technician',p_technician,'bay',p_bay
 )::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text||':'||auth.uid()::text||':'||p_request_id::text,0));
 SELECT * INTO prior FROM shop_admin.offline_transition_receipts
  WHERE shop_id=s AND user_id=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF prior.payload_hash IS DISTINCT FROM payload_hash THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This transition request ID was already used with different details.';
   END IF;
   RETURN prior.result;
 END IF;
 result:=transition_order(p_order,p_status,p_expected_version,p_eta_minutes,p_parts_vendor,
   p_qc_signoff,p_notes,p_technician,p_bay);
 INSERT INTO shop_admin.offline_transition_receipts(shop_id,user_id,request_id,repair_order_id,payload_hash,result)
  VALUES(s,auth.uid(),p_request_id,p_order,payload_hash,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.transition_order_idempotent(uuid,uuid,uuid,integer,integer,uuid,boolean,text,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.transition_order_idempotent(uuid,uuid,uuid,integer,integer,uuid,boolean,text,uuid,uuid) TO authenticated;
--> statement-breakpoint

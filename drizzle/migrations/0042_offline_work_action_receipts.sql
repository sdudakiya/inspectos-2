CREATE TABLE shop_admin.offline_work_action_receipts (
 shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 repair_order_id uuid NOT NULL REFERENCES public.repair_orders(id) ON DELETE CASCADE,
 payload_hash text NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(shop_id,user_id,request_id)
);
REVOKE ALL ON shop_admin.offline_work_action_receipts FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE FUNCTION public.operations_action_idempotent(
 p_request_id uuid,p_action text,p_order uuid,p_data jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE s uuid:=require_permission('board.view'); prior shop_admin.offline_work_action_receipts%ROWTYPE;
 result jsonb; payload_hash text; payload jsonb;
BEGIN
 IF p_request_id IS NULL OR p_order IS NULL OR p_action NOT IN ('task','clock_start','clock_stop') OR
    p_data IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>10000 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Repair action details are invalid.';
 END IF;
 payload:=jsonb_build_object('action',p_action,'order',p_order,'data',p_data);
 payload_hash:=encode(extensions.digest(convert_to(payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text||':'||auth.uid()::text||':'||p_request_id::text,0));
 SELECT * INTO prior FROM shop_admin.offline_work_action_receipts
  WHERE shop_id=s AND user_id=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF prior.payload_hash IS DISTINCT FROM payload_hash THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This repair action request ID was already used with different details.';
   END IF;
   RETURN prior.result;
 END IF;
 result:=operations_action(p_action,p_order,p_data);
 INSERT INTO shop_admin.offline_work_action_receipts(shop_id,user_id,request_id,repair_order_id,payload_hash,result)
  VALUES(s,auth.uid(),p_request_id,p_order,payload_hash,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.operations_action_idempotent(uuid,text,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.operations_action_idempotent(uuid,text,uuid,jsonb) TO authenticated;

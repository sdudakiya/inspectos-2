-- Extend the existing per-user, per-shop offline receipt to financial actions.
-- The wrapped operation and its receipt commit in the same transaction, so an
-- uncertain client response can safely be retried without issuing twice.
CREATE OR REPLACE FUNCTION public.operations_action_idempotent(
 p_request_id uuid,p_action text,p_order uuid,p_data jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE s uuid; prior shop_admin.offline_work_action_receipts%ROWTYPE;
 result jsonb; payload_hash text; payload jsonb;
BEGIN
 IF p_request_id IS NULL OR p_order IS NULL OR
    p_action NOT IN ('task','clock_start','clock_stop','part_create','part_update','invoice','payment','refund','invoice_void') OR
    p_data IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>10000 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Repair or billing action details are invalid.';
 END IF;
 s:=require_permission(CASE WHEN p_action IN ('invoice','payment','refund','invoice_void') THEN 'reports.shop' ELSE 'board.view' END);
 payload:=jsonb_build_object('action',p_action,'order',p_order,'data',p_data);
 payload_hash:=encode(extensions.digest(convert_to(payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text||':'||auth.uid()::text||':'||p_request_id::text,0));
 SELECT * INTO prior FROM shop_admin.offline_work_action_receipts
  WHERE shop_id=s AND user_id=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF prior.payload_hash IS DISTINCT FROM payload_hash THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This action request ID was already used with different details.';
   END IF;
   RETURN prior.result;
 END IF;
 result:=operations_action(p_action,p_order,p_data);
 INSERT INTO shop_admin.offline_work_action_receipts(shop_id,user_id,request_id,repair_order_id,payload_hash,result)
  VALUES(s,auth.uid(),p_request_id,p_order,payload_hash,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.operations_action_idempotent(uuid,text,uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.operations_action_idempotent(uuid,text,uuid,jsonb) TO authenticated;

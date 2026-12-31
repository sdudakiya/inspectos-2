CREATE TABLE shop_admin.offline_stock_receipts (
 shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 payload_hash text NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(shop_id,user_id,request_id)
);
REVOKE ALL ON shop_admin.offline_stock_receipts FROM PUBLIC,anon,authenticated;
--> statement-breakpoint

CREATE FUNCTION public.adjust_stock_idempotent(
 p_request_id uuid,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,shop_admin,pg_temp AS $$
DECLARE s uuid:=require_permission('parts.manage'); prior shop_admin.offline_stock_receipts%ROWTYPE;
 result jsonb; payload_hash text; quantity numeric;
BEGIN
 IF p_request_id IS NULL OR p_data IS NULL OR jsonb_typeof(p_data)<>'object' OR
    length(btrim(coalesce(p_data->>'sku','')))=0 OR length(btrim(coalesce(p_data->>'sku','')))>100 OR
    length(btrim(coalesce(p_data->>'title','')))=0 OR length(btrim(coalesce(p_data->>'title','')))>200 OR
    length(btrim(coalesce(p_data->>'note','')))<3 OR length(coalesce(p_data->>'note',''))>1000 OR
    coalesce(p_data->>'quantity','') !~ '^-?[0-9]+(\.[0-9]{1,2})?$' OR
    (SELECT count(*) FROM jsonb_object_keys(p_data))<>4 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Stock adjustment details are invalid.';
 END IF;
 quantity:=(p_data->>'quantity')::numeric;
 IF quantity=0 OR abs(quantity)>1000000000 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Stock quantity is outside the allowed range.';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text||':'||auth.uid()::text||':'||p_request_id::text,0));
 payload_hash:=encode(extensions.digest(convert_to(jsonb_build_object(
   'sku',btrim(p_data->>'sku'),'title',btrim(p_data->>'title'),
   'quantity',quantity,'note',btrim(p_data->>'note')
 )::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prior FROM shop_admin.offline_stock_receipts
  WHERE shop_id=s AND user_id=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF prior.payload_hash IS DISTINCT FROM payload_hash THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This stock request ID was already used with different details.';
   END IF;
   RETURN prior.result;
 END IF;
 result:=operations_action('stock_adjust',NULL,p_data);
 INSERT INTO shop_admin.offline_stock_receipts(shop_id,user_id,request_id,payload_hash,result)
  VALUES(s,auth.uid(),p_request_id,payload_hash,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.adjust_stock_idempotent(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock_idempotent(uuid,jsonb) TO authenticated;

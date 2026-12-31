-- A receipt belongs to one advisor in one shop. Replays are read-only, even if the
-- inspection was subsequently published. An intervening edit remains a conflict.
CREATE TABLE shop_admin.finding_receipts (
 shop_id uuid NOT NULL, advisor_id uuid NOT NULL, request_id uuid NOT NULL,
 item_id uuid NOT NULL REFERENCES public.dvi_items(id) ON DELETE CASCADE,
 PRIMARY KEY(shop_id,advisor_id,request_id)
);
CREATE FUNCTION public.create_dvi_finding(p_dvi uuid,p_category text,p_title text,p_condition text,
 p_notes text,p_cost numeric,p_request_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s uuid:=require_permission('dvi.edit'); item dvi_items%ROWTYPE; created uuid;
BEGIN
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
 PERFORM 1 FROM repair_orders ro JOIN dvi_inspections di ON ro.id=di.repair_order_id
 WHERE di.id=p_dvi AND ro.shop_id=s AND di.shop_id=s FOR SHARE OF ro;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM 1 FROM dvi_inspections WHERE id=p_dvi AND shop_id=s FOR UPDATE;
 SELECT i.* INTO item FROM shop_admin.finding_receipts f JOIN dvi_items i ON i.id=f.item_id
 WHERE f.shop_id=s AND f.advisor_id=auth.uid() AND f.request_id=p_request_id;
 IF FOUND THEN
   IF item.dvi_id=p_dvi AND item.category=btrim(p_category) AND item.title=btrim(p_title)
      AND item.condition=p_condition AND item.technician_notes IS NOT DISTINCT FROM nullif(btrim(p_notes),'')
      AND item.estimated_cost IS NOT DISTINCT FROM (CASE WHEN p_condition<>'green' THEN p_cost END)
   THEN RETURN item.id; END IF;
   RAISE EXCEPTION 'STALE_VERSION' USING DETAIL='The saved finding differs from this retry. Review both versions.';
 END IF;
 created:=save_dvi_item(p_dvi,p_category,p_title,p_condition,p_notes,p_cost);
 INSERT INTO shop_admin.finding_receipts VALUES(s,auth.uid(),p_request_id,created);
 RETURN created;
END $$;
REVOKE ALL ON FUNCTION public.create_dvi_finding(uuid,text,text,text,text,numeric,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_dvi_finding(uuid,text,text,text,text,numeric,uuid) TO authenticated;

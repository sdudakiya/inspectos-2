-- All finding writes serialize on their parent and carry an optimistic timestamp.
-- Clients never have authority over customer_approved.
CREATE OR REPLACE FUNCTION public.save_dvi_item(
  p_dvi uuid,p_category text,p_title text,p_condition text,p_notes text,p_cost numeric,
  p_item uuid DEFAULT NULL,p_expected_updated_at timestamptz DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('dvi.edit'); d dvi_inspections%ROWTYPE; i dvi_items%ROWTYPE; v_id uuid;
BEGIN
  SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi AND shop_id=v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF d.sent_at IS NOT NULL THEN RAISE EXCEPTION 'INSPECTION_PUBLISHED'; END IF;
  IF length(btrim(coalesce(p_category,''))) NOT BETWEEN 1 AND 100
    OR length(btrim(coalesce(p_title,''))) NOT BETWEEN 1 AND 200
    OR length(coalesce(p_notes,'')) > 4000 OR p_condition NOT IN ('red','yellow','green')
    OR p_cost < 0 OR p_cost > 99999999.99 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Check the finding title, condition, notes and estimate';
  END IF;
  IF p_item IS NOT NULL THEN
    SELECT * INTO i FROM dvi_items WHERE id=p_item AND dvi_id=d.id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    IF p_expected_updated_at IS DISTINCT FROM i.updated_at THEN
      RAISE EXCEPTION 'STALE_VERSION' USING DETAIL='Someone changed this finding. Review their latest version before saving yours.';
    END IF;
    UPDATE dvi_items SET category=btrim(p_category),title=btrim(p_title),condition=p_condition,
      technician_notes=nullif(btrim(p_notes),''),estimated_cost=p_cost WHERE id=i.id RETURNING id INTO v_id;
  ELSE
    IF EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id AND category=btrim(p_category) AND title=btrim(p_title)) THEN
      RAISE EXCEPTION 'STALE_VERSION' USING DETAIL='This finding was already added. Refresh the inspection.';
    END IF;
    INSERT INTO dvi_items(shop_id,dvi_id,category,title,condition,technician_notes,estimated_cost)
      VALUES(v_shop,d.id,btrim(p_category),btrim(p_title),p_condition,nullif(btrim(p_notes),''),p_cost) RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.save_dvi_item(uuid,text,text,text,text,numeric,uuid,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_dvi_item(uuid,text,text,text,text,numeric,uuid,timestamptz) TO authenticated;
-- Revoke column grants as well as table grants.
REVOKE INSERT,UPDATE,DELETE ON public.dvi_items FROM authenticated;
REVOKE UPDATE(id,shop_id,dvi_id,category,title,condition,technician_notes,estimated_cost) ON public.dvi_items FROM authenticated;

DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='dvi_items') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.dvi_items;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='dvi_media') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.dvi_media;
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE INDEX idx_ro_created_page ON public.repair_orders(shop_id,is_archived,status_updated_at,id);
CREATE INDEX idx_ro_vehicle_history ON public.repair_orders(shop_id,vehicle_id,created_at DESC,id);
CREATE INDEX idx_ro_customer_history ON public.repair_orders(shop_id,customer_id,created_at DESC,id);
CREATE INDEX idx_customer_search_name ON public.customers USING gin(lower(first_name || ' ' || last_name) extensions.gin_trgm_ops);
CREATE INDEX idx_vehicle_search_plate ON public.vehicles USING gin(lower(license_plate) extensions.gin_trgm_ops);
CREATE INDEX idx_vehicle_search_vin ON public.vehicles USING gin(lower(vin) extensions.gin_trgm_ops);
CREATE OR REPLACE FUNCTION public.search_orders(p_query text DEFAULT '',p_scope text DEFAULT 'active',p_wait text DEFAULT 'all',p_page integer DEFAULT 0,p_page_size integer DEFAULT 100,p_vehicle uuid DEFAULT NULL,p_customer uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('board.view'); v_pattern text; v_result jsonb;
BEGIN
  IF p_scope NOT IN ('active','archived','all') OR p_wait NOT IN ('all','waiting','dropoff','shuttle','loaner','tow')
    OR p_page IS NULL OR p_page<0 OR p_page>100000 OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100 OR length(coalesce(p_query,''))>200 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED';
  END IF;
  -- Escaping keeps '%' and '_' literal; caller text never becomes query syntax.
  v_pattern := '%' || replace(replace(replace(lower(btrim(coalesce(p_query,''))), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  WITH matches AS MATERIALIZED (
    SELECT b.* FROM board_orders b WHERE b.shop_id=v_shop
      AND (p_scope='all' OR b.is_archived=(p_scope='archived'))
      AND (p_wait='all' OR b.wait_type=p_wait)
      AND (p_vehicle IS NULL OR b.vehicle_id=p_vehicle)
      AND (p_customer IS NULL OR b.customer_id=p_customer)
      AND (v_pattern='%%' OR lower(b.ro_number) LIKE v_pattern
        OR lower(b.customer_first_name || ' ' || b.customer_last_name) LIKE v_pattern
        OR lower(b.customer_phone) LIKE v_pattern OR lower(b.license_plate) LIKE v_pattern OR lower(b.vin) LIKE v_pattern
        OR lower(concat_ws(' ',b.vehicle_year::text,b.vehicle_make,b.vehicle_model)) LIKE v_pattern)
  ), page AS (SELECT * FROM matches ORDER BY status_updated_at,id LIMIT p_page_size OFFSET p_page*p_page_size)
  SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM page),'[]'::jsonb),'total',(SELECT count(*) FROM matches)) INTO v_result;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.search_orders(text,text,text,integer,integer,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.search_orders(text,text,text,integer,integer,uuid,uuid) TO authenticated;

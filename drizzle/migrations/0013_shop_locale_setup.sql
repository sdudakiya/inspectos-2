ALTER TABLE public.shops ADD COLUMN country_code text CHECK(country_code ~ '^[A-Z]{2}$');
ALTER TABLE public.shops ADD COLUMN currency_code text CHECK(currency_code ~ '^[A-Z]{3}$');
ALTER TABLE public.shops ADD COLUMN locale text CHECK(length(locale) BETWEEN 2 AND 35);
ALTER TABLE public.shops ADD COLUMN distance_unit text CHECK(distance_unit IN ('km','mi'));
ALTER TABLE public.shops ADD COLUMN setup_completed_at timestamptz;
-- Preserve the assumptions used for existing shops; new shops must choose.
UPDATE public.shops SET country_code='US',currency_code='USD',locale='en-US',distance_unit='mi';
ALTER TABLE public.shops ALTER COLUMN timezone SET DEFAULT 'UTC';
GRANT UPDATE(country_code,currency_code,locale,distance_unit,setup_completed_at) ON public.shops TO authenticated;
ALTER TABLE public.dvi_inspections ADD COLUMN currency_code text;
ALTER TABLE public.dvi_inspections ADD COLUMN display_locale text;
UPDATE public.dvi_inspections SET currency_code='USD',display_locale='en-US' WHERE sent_at IS NOT NULL;
-- Protect historical prices from later currency changes at shop level.
CREATE OR REPLACE FUNCTION public.capture_estimate_locale()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s shops%ROWTYPE;
BEGIN
  IF OLD.sent_at IS NULL AND NEW.sent_at IS NOT NULL THEN
    SELECT * INTO s FROM shops WHERE id=NEW.shop_id;
    IF s.currency_code IS NULL OR s.country_code IS NULL OR s.distance_unit IS NULL OR s.locale IS NULL THEN
      RAISE EXCEPTION 'SHOP_SETUP_REQUIRED' USING DETAIL='Choose your country, currency, locale and distance unit in Settings before publishing an estimate';
    END IF;
    NEW.currency_code := s.currency_code; NEW.display_locale := s.locale;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.capture_estimate_locale() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER capture_estimate_locale BEFORE UPDATE ON public.dvi_inspections FOR EACH ROW EXECUTE FUNCTION public.capture_estimate_locale();

CREATE OR REPLACE FUNCTION public.portal_get(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_order uuid := portal_order(p_token); d dvi_inspections%ROWTYPE; o repair_orders%ROWTYPE;
  v_shop shops%ROWTYPE; v_status status_pipelines%ROWTYPE; v_vehicle text; v_customer text; v_advisor text; v_history jsonb; v_versions jsonb;
BEGIN
  IF v_order IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM repair_orders WHERE id=v_order FOR UPDATE;
  IF portal_order(p_token) IS DISTINCT FROM o.id THEN RETURN NULL; END IF;
  SELECT * INTO d FROM dvi_inspections WHERE id=portal_resolve(p_token) FOR UPDATE;
  IF d.id IS NOT NULL AND d.customer_viewed_at IS NULL THEN
    UPDATE dvi_inspections SET customer_viewed_at=now() WHERE id=d.id;
    INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
      VALUES(o.shop_id,o.id,NULL,'CUSTOMER_VIEWED',jsonb_build_object('dviId',d.id));
  END IF;
  SELECT * INTO v_shop FROM shops WHERE id=o.shop_id;
  SELECT * INTO v_status FROM status_pipelines WHERE id=o.current_status_id;
  SELECT concat_ws(' ',year::text,make,model) INTO v_vehicle FROM vehicles WHERE id=o.vehicle_id;
  SELECT first_name INTO v_customer FROM customers WHERE id=o.customer_id;
  SELECT concat_ws(' ',first_name,last_name) INTO v_advisor FROM profiles WHERE id=o.service_advisor_id;
  -- Deliberate allowlist: internal audit notes, IPs, and staff-only events never leak.
  SELECT coalesce(jsonb_agg(t.event ORDER BY t.at DESC),'[]') INTO v_history FROM (
    SELECT a.created_at AS at,jsonb_build_object('id',a.id,'at',a.created_at,'kind','status','message',s.label) AS event
      FROM audit_events a JOIN status_pipelines s ON s.id::text=a.payload->>'toStatusId' AND s.shop_id=o.shop_id
      WHERE a.repair_order_id=o.id AND a.event_type='STATUS_TRANSITION'
    UNION ALL
    SELECT u.created_at,jsonb_build_object('id',u.id,'at',u.created_at,'kind',u.kind,'message',u.message)
      FROM service_updates u WHERE u.repair_order_id=o.id
  ) t;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',di.id,'version',di.version,'publishedAt',di.sent_at,
    'authorizedAt',di.customer_authorized_at,'acknowledgedAt',di.advisor_acknowledged_at,'revisionNote',di.revision_note,
    'consent',di.consent_text,'currency',di.currency_code,'locale',di.display_locale,'items',portal_items(di.id)) ORDER BY di.version DESC),'[]') INTO v_versions
    FROM dvi_inspections di WHERE di.repair_order_id=o.id AND di.sent_at IS NOT NULL;
  RETURN jsonb_build_object(
    'shop',jsonb_build_object('name',v_shop.name,'phone',v_shop.phone_number,'currency',coalesce(d.currency_code,v_shop.currency_code),'locale',coalesce(d.display_locale,v_shop.locale),'timezone',v_shop.timezone,'distanceUnit',v_shop.distance_unit),
    'customerName',v_customer,'vehicle',v_vehicle,'roNumber',o.ro_number,
    'inspectionId',d.id,'version',d.version,'revisionNote',d.revision_note,'publishedAt',d.sent_at,
    'authorizedAt',d.customer_authorized_at,'acknowledgedAt',d.advisor_acknowledged_at,'consent',d.consent_text,
    'items',portal_items(d.id),'versions',v_versions,
    'status',v_status.label,'statusCode',v_status.status_code,'eta',o.eta_due_at,'isComplete',v_status.is_terminal,
    'advisor',v_advisor,'updatedAt',greatest(o.updated_at,d.updated_at),
    'timeline',v_history,'checkedInAt',o.created_at,
    'revisionPending',EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=o.id AND sent_at IS NULL)
  );
END $$;


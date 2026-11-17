-- Record actual work/invoice amounts independently of estimate authorization.
ALTER TABLE public.repair_orders ADD COLUMN performed_total_cents bigint CHECK(performed_total_cents >= 0);
ALTER TABLE public.repair_orders ADD COLUMN invoiced_total_cents bigint CHECK(invoiced_total_cents >= 0);
ALTER TABLE public.repair_orders ADD COLUMN totals_currency text;
ALTER TABLE public.repair_orders ADD COLUMN totals_updated_at timestamptz;
CREATE OR REPLACE FUNCTION public.record_service_totals(p_order uuid,p_performed bigint,p_invoiced bigint,p_note text,p_expected_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('reports.shop'); o repair_orders%ROWTYPE; v_currency text;
BEGIN
  SELECT * INTO o FROM repair_orders WHERE id=p_order AND shop_id=v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF p_expected_version IS DISTINCT FROM o.row_version THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
  IF p_performed < 0 OR p_invoiced < 0 OR p_performed > 9999999999 OR p_invoiced > 9999999999
    OR length(btrim(coalesce(p_note,''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Use non-negative totals and describe the work or invoice being recorded';
  END IF;
  SELECT currency_code INTO v_currency FROM dvi_inspections WHERE repair_order_id=o.id AND sent_at IS NOT NULL ORDER BY version DESC LIMIT 1;
  v_currency := coalesce(o.totals_currency,v_currency);
  IF v_currency IS NULL THEN SELECT currency_code INTO v_currency FROM shops WHERE id=v_shop; END IF;
  IF v_currency IS NULL THEN RAISE EXCEPTION 'SHOP_SETUP_REQUIRED'; END IF;
  UPDATE repair_orders SET performed_total_cents=p_performed,invoiced_total_cents=p_invoiced,
    totals_currency=v_currency,totals_updated_at=now(),row_version=row_version+1 WHERE id=o.id;
  INSERT INTO service_updates(shop_id,repair_order_id,message,kind,author_id) VALUES(v_shop,o.id,btrim(p_note),'progress',auth.uid());
  INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload) VALUES(v_shop,o.id,auth.uid(),'SERVICE_TOTALS_RECORDED',
    jsonb_build_object('performedCents',p_performed,'invoicedCents',p_invoiced,'currency',v_currency));
END $$;
REVOKE ALL ON FUNCTION public.record_service_totals(uuid,bigint,bigint,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_service_totals(uuid,bigint,bigint,text,integer) TO authenticated;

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
    'totals',jsonb_build_object('performedCents',o.performed_total_cents,'invoicedCents',o.invoiced_total_cents,'currency',o.totals_currency,'updatedAt',o.totals_updated_at),
    'revisionPending',EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=o.id AND sent_at IS NULL)
  );
END $$;


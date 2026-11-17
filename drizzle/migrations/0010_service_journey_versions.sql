-- Immutable published estimates, stable service links and customer-safe progress.
ALTER TABLE public.dvi_inspections DROP CONSTRAINT dvi_inspections_repair_order_id_template_id_key;
ALTER TABLE public.dvi_inspections ADD COLUMN version integer NOT NULL DEFAULT 1;
WITH ranked AS (SELECT id, row_number() OVER (PARTITION BY repair_order_id ORDER BY created_at, id) AS n FROM public.dvi_inspections)
UPDATE public.dvi_inspections d SET version = r.n FROM ranked r WHERE r.id = d.id;
ALTER TABLE public.dvi_inspections ADD CONSTRAINT dvi_version_unique UNIQUE (repair_order_id, version);
ALTER TABLE public.dvi_inspections ADD COLUMN revision_note text;
ALTER TABLE public.dvi_inspections ADD COLUMN advisor_acknowledged_at timestamptz;
ALTER TABLE public.dvi_inspections ADD COLUMN advisor_acknowledged_by uuid REFERENCES public.profiles(id);
ALTER TABLE public.dvi_inspections ADD COLUMN share_opened_at timestamptz;
-- Copies reference immutable original objects; each version owns its own media row.
ALTER TABLE public.dvi_media DROP CONSTRAINT dvi_media_storage_key_key;
DROP INDEX public.idx_dvi_media_original;
CREATE INDEX idx_dvi_media_storage_key ON public.dvi_media(storage_key);
CREATE INDEX idx_dvi_media_original ON public.dvi_media(original_storage_key);

CREATE TABLE public.service_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id),
  repair_order_id uuid NOT NULL REFERENCES public.repair_orders(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days',
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_service_links_order ON public.service_links(repair_order_id);
ALTER TABLE public.service_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_links FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_links TO authenticated;
CREATE POLICY service_links_read ON public.service_links FOR SELECT TO authenticated
  USING (shop_id = current_shop_id() AND has_permission('dvi.send'));

CREATE OR REPLACE FUNCTION public.create_service_link(p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_shop uuid := require_permission('dvi.send'); v_token text;
BEGIN
  PERFORM 1 FROM repair_orders WHERE id = p_order AND shop_id = v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  INSERT INTO service_links(shop_id, repair_order_id, token_hash)
    VALUES(v_shop, p_order, encode(extensions.digest(v_token, 'sha256'), 'hex'));
  INSERT INTO audit_events(shop_id, repair_order_id, user_id, event_type, payload)
    VALUES(v_shop, p_order, auth.uid(), 'SERVICE_LINK_PREPARED', '{}');
  RETURN jsonb_build_object('token', v_token, 'expiresAt', now() + interval '90 days');
END $$;
REVOKE ALL ON FUNCTION public.create_service_link(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_service_link(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_service_links(p_order uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_shop uuid := require_permission('dvi.send');
BEGIN
  PERFORM 1 FROM repair_orders WHERE id = p_order AND shop_id = v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  UPDATE service_links SET revoked_at = now() WHERE repair_order_id = p_order AND revoked_at IS NULL;
  UPDATE dvi_inspections SET access_token_expires_at = now() WHERE repair_order_id = p_order;
  INSERT INTO audit_events(shop_id, repair_order_id, user_id, event_type, payload)
    VALUES(v_shop, p_order, auth.uid(), 'SERVICE_LINKS_REVOKED', '{}');
END $$;
REVOKE ALL ON FUNCTION public.revoke_service_links(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_service_links(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.portal_order(p_token text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
  SELECT repair_order_id FROM service_links
    WHERE token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') AND expires_at > now() AND revoked_at IS NULL
  UNION ALL
  SELECT repair_order_id FROM dvi_inspections
    WHERE access_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') AND access_token_expires_at > now()
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.portal_order(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_order(text) TO service_role;
CREATE OR REPLACE FUNCTION public.portal_resolve(p_token text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM dvi_inspections WHERE repair_order_id = portal_order(p_token) AND sent_at IS NOT NULL
    ORDER BY version DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.dvi_revise(p_dvi uuid, p_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_shop uuid := require_permission('dvi.edit'); d dvi_inspections%ROWTYPE; v_new uuid; v_item uuid; i dvi_items%ROWTYPE;
BEGIN
  SELECT * INTO d FROM dvi_inspections WHERE id = p_dvi AND shop_id = v_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM 1 FROM repair_orders WHERE id = d.repair_order_id FOR UPDATE;
  SELECT * INTO d FROM dvi_inspections WHERE id = p_dvi FOR UPDATE;
  IF d.sent_at IS NULL OR length(btrim(coalesce(p_note,''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Publish the current estimate and describe why a revision is needed';
  END IF;
  IF EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id = d.repair_order_id AND version > d.version) THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'A newer estimate already exists';
  END IF;
  INSERT INTO dvi_inspections(shop_id, repair_order_id, template_id, technician_id, version, revision_note)
    VALUES(v_shop, d.repair_order_id, d.template_id, auth.uid(), d.version + 1, btrim(p_note)) RETURNING id INTO v_new;
  FOR i IN SELECT * FROM dvi_items WHERE dvi_id = d.id ORDER BY created_at LOOP
    INSERT INTO dvi_items(shop_id,dvi_id,category,title,condition,technician_notes,estimated_cost)
      VALUES(v_shop,v_new,i.category,i.title,i.condition,i.technician_notes,i.estimated_cost) RETURNING id INTO v_item;
    INSERT INTO dvi_media(shop_id,dvi_item_id,storage_key,original_storage_key,media_type,content_type,byte_size,annotation_data)
      SELECT v_shop,v_item,storage_key,original_storage_key,media_type,content_type,byte_size,annotation_data FROM dvi_media WHERE dvi_item_id=i.id;
  END LOOP;
  -- Pending revised work cannot inherit a previous version's approval gate.
  UPDATE repair_orders SET dvi_status='in_progress',row_version=row_version+1 WHERE id=d.repair_order_id;
  INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
    VALUES(v_shop,d.repair_order_id,auth.uid(),'ESTIMATE_REVISION_STARTED',jsonb_build_object('dviId',v_new,'version',d.version+1));
  RETURN v_new;
END $$;
REVOKE ALL ON FUNCTION public.dvi_revise(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dvi_revise(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.dvi_send(p_dvi uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_shop uuid := require_permission('dvi.send'); d dvi_inspections%ROWTYPE; v_link jsonb;
BEGIN
  SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi AND shop_id=v_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM 1 FROM repair_orders WHERE id=d.repair_order_id FOR UPDATE;
  SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi FOR UPDATE;
  IF EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=d.repair_order_id AND version>d.version) THEN
    RAISE EXCEPTION 'STALE_VERSION';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id) THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Record at least one finding before publishing';
  END IF;
  IF EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id AND condition<>'green' AND estimated_cost IS NULL) THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Set an explicit price for every recommendation before publishing (use 0 for free work)';
  END IF;
  IF EXISTS(SELECT 1 FROM dvi_media m JOIN dvi_items i ON i.id=m.dvi_item_id WHERE i.dvi_id=d.id AND (
    NOT EXISTS(SELECT 1 FROM storage.objects so WHERE so.bucket_id='dvi-media' AND so.name=m.storage_key)
    OR (m.original_storage_key IS NOT NULL AND NOT EXISTS(SELECT 1 FROM storage.objects so WHERE so.bucket_id='dvi-media' AND so.name=m.original_storage_key)))) THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Some inspection photos are missing from storage. Restore or remove those attachments before publishing.';
  END IF;
  IF d.sent_at IS NULL THEN
    UPDATE dvi_inspections SET sent_at=now() WHERE id=d.id;
    INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
      VALUES(v_shop,d.repair_order_id,auth.uid(),'ESTIMATE_PUBLISHED',jsonb_build_object('dviId',d.id,'version',d.version));
  END IF;
  v_link := create_service_link(d.repair_order_id);
  RETURN v_link || jsonb_build_object('repairOrderId',d.repair_order_id);
END $$;

CREATE OR REPLACE FUNCTION public.record_inspection_share(p_dvi uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('dvi.send'); d dvi_inspections%ROWTYPE;
BEGIN
  SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi AND shop_id=v_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM 1 FROM repair_orders WHERE id=d.repair_order_id FOR UPDATE;
  IF d.sent_at IS NULL THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
  UPDATE dvi_inspections SET share_opened_at=coalesce(share_opened_at,now()) WHERE id=d.id;
  IF NOT EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=d.repair_order_id AND version>d.version) THEN
    UPDATE repair_orders SET dvi_status=CASE WHEN d.customer_authorized_at IS NULL THEN 'sent' ELSE 'approved' END,
      row_version=row_version+1 WHERE id=d.repair_order_id;
  END IF;
  INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
    VALUES(v_shop,d.repair_order_id,auth.uid(),'INSPECTION_SHARE_OPENED',jsonb_build_object('dviId',d.id));
END $$;
REVOKE ALL ON FUNCTION public.record_inspection_share(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_inspection_share(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.acknowledge_approval(p_dvi uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('dvi.send'); d dvi_inspections%ROWTYPE;
BEGIN
  UPDATE dvi_inspections SET advisor_acknowledged_at=now(),advisor_acknowledged_by=auth.uid()
    WHERE id=p_dvi AND shop_id=v_shop AND customer_authorized_at IS NOT NULL AND advisor_acknowledged_at IS NULL RETURNING * INTO d;
  IF FOUND THEN INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
    VALUES(v_shop,d.repair_order_id,auth.uid(),'APPROVAL_ACKNOWLEDGED',jsonb_build_object('dviId',d.id)); END IF;
END $$;
REVOKE ALL ON FUNCTION public.acknowledge_approval(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_approval(uuid) TO authenticated;

CREATE TABLE public.service_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES public.shops(id),
  repair_order_id uuid NOT NULL REFERENCES public.repair_orders(id),
  message text NOT NULL CHECK(length(btrim(message)) BETWEEN 1 AND 2000),
  kind text NOT NULL CHECK(kind IN ('progress','delay','completed','handover')),
  author_id uuid NOT NULL REFERENCES public.profiles(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_service_updates_order ON public.service_updates(repair_order_id,created_at);
ALTER TABLE public.service_updates ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.service_updates TO authenticated;
CREATE POLICY service_updates_read ON public.service_updates FOR SELECT TO authenticated USING(shop_id=current_shop_id());
CREATE OR REPLACE FUNCTION public.post_service_update(p_order uuid,p_message text,p_kind text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('ro.transition');
BEGIN
  PERFORM 1 FROM repair_orders WHERE id=p_order AND shop_id=v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  INSERT INTO service_updates(shop_id,repair_order_id,message,kind,author_id) VALUES(v_shop,p_order,btrim(p_message),p_kind,auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.post_service_update(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.post_service_update(uuid,text,text) TO authenticated;

-- One shared representation for current findings and historical approval receipts.
CREATE OR REPLACE FUNCTION public.portal_items(p_dvi uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',i.id,'category',i.category,'title',i.title,'condition',i.condition,'notes',i.technician_notes,
  'estimatedCostCents',CASE WHEN i.estimated_cost IS NULL THEN NULL ELSE round(i.estimated_cost*100)::bigint END,
  'customerApproved',i.customer_approved,
  'media',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'storageKey',m.storage_key,'originalStorageKey',m.original_storage_key,'type',m.media_type) ORDER BY m.created_at,m.id)
    FROM dvi_media m WHERE m.dvi_item_id=i.id AND m.shop_id=i.shop_id),'[]'::jsonb)
) ORDER BY i.created_at,i.id),'[]'::jsonb) FROM dvi_items i WHERE i.dvi_id=p_dvi
$$;
REVOKE ALL ON FUNCTION public.portal_items(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.portal_get(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_order uuid := portal_order(p_token); d dvi_inspections%ROWTYPE; o repair_orders%ROWTYPE;
  v_shop shops%ROWTYPE; v_status status_pipelines%ROWTYPE; v_vehicle text; v_customer text; v_advisor text; v_history jsonb; v_versions jsonb;
BEGIN
  IF v_order IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM repair_orders WHERE id=v_order FOR UPDATE;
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
    'consent',di.consent_text,'items',portal_items(di.id)) ORDER BY di.version DESC),'[]') INTO v_versions
    FROM dvi_inspections di WHERE di.repair_order_id=o.id AND di.sent_at IS NOT NULL;
  RETURN jsonb_build_object(
    'shop',jsonb_build_object('name',v_shop.name,'phone',v_shop.phone_number),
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

CREATE OR REPLACE FUNCTION public.dvi_start(p_order uuid, p_template uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := require_permission('dvi.edit');
  o repair_orders%ROWTYPE;
  v_tpl uuid;
  v_dvi uuid;
BEGIN
  SELECT * INTO o FROM repair_orders WHERE id = p_order AND shop_id = v_shop FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Repair order not found';
  END IF;

  SELECT id INTO v_dvi FROM dvi_inspections WHERE repair_order_id = o.id ORDER BY version DESC LIMIT 1;
  IF v_dvi IS NOT NULL THEN
    RETURN v_dvi;
  END IF;

  IF p_template IS NOT NULL THEN
    SELECT id INTO v_tpl FROM dvi_templates WHERE id = p_template AND shop_id = v_shop;
    IF v_tpl IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Inspection template not found';
    END IF;
  ELSE
    SELECT id INTO v_tpl FROM dvi_templates WHERE shop_id = v_shop ORDER BY is_default DESC, title LIMIT 1;
  END IF;

  IF v_tpl IS NULL THEN
    RAISE EXCEPTION 'INTERNAL' USING DETAIL = 'No inspection template configured';
  END IF;

  INSERT INTO dvi_inspections (shop_id, repair_order_id, template_id, technician_id)
  VALUES (v_shop, o.id, v_tpl, auth.uid())
  RETURNING id INTO v_dvi;

  IF o.dvi_status = 'not_started' THEN
    UPDATE repair_orders SET dvi_status = 'in_progress', row_version = row_version + 1 WHERE id = o.id;
  END IF;

  RETURN v_dvi;
END $$;

REVOKE EXECUTE ON FUNCTION public.dvi_start(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dvi_start(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.portal_authorize(
  p_token text,
  p_decisions jsonb,
  p_signature_key text,
  p_ip text,
  p_ua text,
  p_consent text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  d public.dvi_inspections%ROWTYPE;
  v_id uuid := public.portal_resolve(p_token);
  dec jsonb;
  v_cents bigint := 0;
  v_declined int := 0;
  v_cost numeric;
  v_expected int;
  v_unique int;
  v_signature bytea;
BEGIN
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'PORTAL_LINK_INVALID' USING DETAIL = 'This link is not valid or has expired';
  END IF;

  PERFORM 1 FROM public.repair_orders WHERE id = public.portal_order(p_token) FOR UPDATE;
  SELECT * INTO d FROM public.dvi_inspections WHERE id = v_id FOR UPDATE;
  IF public.portal_resolve(p_token) IS DISTINCT FROM d.id THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'A newer estimate is available. Review it before approving.';
  END IF;
  IF EXISTS(SELECT 1 FROM dvi_inspections WHERE repair_order_id=d.repair_order_id AND version>d.version) THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'The shop is preparing a revised estimate. Please wait for the new version.';
  END IF;
  IF d.customer_authorized_at IS NOT NULL THEN
    RAISE EXCEPTION 'PORTAL_ALREADY_AUTHORIZED' USING DETAIL = 'This inspection has already been authorized';
  END IF;

  -- Consent and signature checks belong to the transaction, including legacy callers.
  IF p_consent IS DISTINCT FROM 'I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.' THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Review and accept the current consent statement';
  END IF;
  IF p_signature_key LIKE 'typed:%' THEN
    IF length(btrim(substr(p_signature_key, 7))) NOT BETWEEN 3 AND 100
      OR length(regexp_replace(substr(p_signature_key, 7), '[[:space:]]', '', 'g')) < 2 THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Enter your full name to sign';
    END IF;
  ELSE
    IF p_signature_key IS NULL OR length(p_signature_key) > 300000
      OR p_signature_key !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'A valid signature is required';
    END IF;
    BEGIN
      v_signature := decode(substr(p_signature_key, 23), 'base64');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'A valid signature is required';
    END;
    IF octet_length(v_signature) NOT BETWEEN 100 AND 200000
      OR encode(substring(v_signature FROM 1 FOR 8), 'hex') <> '89504e470d0a1a0a' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'A valid signature is required';
    END IF;
  END IF;

  IF p_decisions IS NULL OR jsonb_typeof(p_decisions) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Decisions must be an array';
  END IF;

  SELECT count(*)::int INTO v_expected
  FROM public.dvi_items
  WHERE dvi_id = d.id AND condition <> 'green';

  SELECT count(DISTINCT value->>'itemId')::int INTO v_unique
  FROM jsonb_array_elements(p_decisions) AS decision(value);

  IF jsonb_array_length(p_decisions) <> v_expected OR v_unique <> jsonb_array_length(p_decisions) THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Submit exactly one decision for each recommended item';
  END IF;

  IF v_expected = 0 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'There is no recommended work to authorize';
  END IF;

  FOR dec IN SELECT value FROM jsonb_array_elements(p_decisions) AS decision(value) LOOP
    IF jsonb_typeof(dec) IS DISTINCT FROM 'object'
      OR coalesce(dec->>'itemId', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Each decision must identify a finding';
    END IF;
    SELECT coalesce(estimated_cost, 0) INTO v_cost
    FROM public.dvi_items
    WHERE id = (dec->>'itemId')::uuid AND dvi_id = d.id AND condition <> 'green';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Decision refers to an unknown or non-recommended item';
    END IF;

    IF jsonb_typeof(dec->'approved') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Each decision must include an approval choice';
    END IF;

    UPDATE public.dvi_items
    SET customer_approved = (dec->>'approved')::boolean
    WHERE id = (dec->>'itemId')::uuid AND dvi_id = d.id;

    IF (dec->>'approved')::boolean THEN
      v_cents := v_cents + round(v_cost * 100);
    ELSE
      v_declined := v_declined + 1;
    END IF;
  END LOOP;

  UPDATE public.dvi_inspections
  SET customer_authorized_at = now(),
      customer_signature_key = p_signature_key,
      customer_ip_address = left(p_ip, 45),
      customer_user_agent = left(p_ua, 500),
      consent_text = p_consent
  WHERE id = d.id;

  UPDATE public.repair_orders
  SET dvi_status = 'approved', row_version = row_version + 1
  WHERE id = d.repair_order_id;

  INSERT INTO public.audit_events (shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (
    d.shop_id,
    d.repair_order_id,
    NULL,
    'DVI_APPROVED',
    jsonb_build_object('dviId', d.id, 'approvedCents', v_cents, 'declined', v_declined, 'ip', p_ip)
  );

  RETURN jsonb_build_object('approvedTotalCents', v_cents, 'declinedCount', v_declined);
END
$$;
REVOKE EXECUTE ON FUNCTION public.portal_authorize(text, jsonb, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_authorize(text, jsonb, text, text, text, text) TO service_role;



CREATE OR REPLACE FUNCTION public.authorize_estimate(p_token text,p_dvi uuid,p_decisions jsonb,p_signature text,p_ip text,p_ua text,p_consent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  PERFORM 1 FROM repair_orders WHERE id=portal_order(p_token) FOR UPDATE;
  IF p_dvi IS NULL OR portal_resolve(p_token) IS DISTINCT FROM p_dvi THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL='The estimate changed. Refresh and review the latest version.';
  END IF;
  RETURN portal_authorize(p_token,p_decisions,p_signature,p_ip,p_ua,p_consent);
END $$;
REVOKE ALL ON FUNCTION public.authorize_estimate(text,uuid,jsonb,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_estimate(text,uuid,jsonb,text,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.transition_order(
  p_order uuid, p_status uuid, p_expected_version int DEFAULT NULL, p_eta_minutes int DEFAULT NULL,
  p_parts_vendor uuid DEFAULT NULL, p_qc_signoff boolean DEFAULT false, p_notes text DEFAULT NULL,
  p_technician uuid DEFAULT NULL, p_bay uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := require_permission('ro.transition');
  o repair_orders%ROWTYPE; cur status_pipelines%ROWTYPE; tgt status_pipelines%ROWTYPE;
  v_flags jsonb; v_elapsed int; v_eta timestamptz; v_dvi text; v_vendor uuid;
  v_tech uuid; v_bay uuid; v_occ text;
BEGIN
  SELECT * INTO o FROM repair_orders WHERE id = p_order AND shop_id = v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Repair order not found'; END IF;
  SELECT * INTO tgt FROM status_pipelines WHERE id = p_status AND shop_id = v_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Target status not found'; END IF;
  SELECT * INTO cur FROM status_pipelines WHERE id = o.current_status_id;
  SELECT feature_flags INTO v_flags FROM shops WHERE id = v_shop;

  IF o.is_archived THEN RAISE EXCEPTION 'ORDER_ARCHIVED' USING DETAIL = 'Repair order is archived'; END IF;
  IF p_expected_version IS NOT NULL AND p_expected_version <> o.row_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'Order was modified by another user', HINT = jsonb_build_object('currentVersion', o.row_version)::text;
  END IF;
  IF tgt.id = o.current_status_id THEN RAISE EXCEPTION 'ALREADY_IN_STATUS' USING DETAIL = 'Order is already in this status'; END IF;
  IF cur.is_terminal AND NOT has_permission('ro.reopen') THEN RAISE EXCEPTION 'REOPEN_NOT_ALLOWED' USING DETAIL = 'Closed repair orders cannot be reopened'; END IF;
  v_elapsed := floor(extract(epoch FROM (now() - o.status_updated_at)));
  IF tgt.cooldown_seconds > 0 AND v_elapsed >= 0 AND v_elapsed < tgt.cooldown_seconds THEN
    RAISE EXCEPTION 'COOLDOWN_ACTIVE' USING DETAIL = 'Cooldown active', HINT = jsonb_build_object('retryAfterSeconds', tgt.cooldown_seconds - v_elapsed)::text;
  END IF;
  IF p_parts_vendor IS NOT NULL THEN
    PERFORM 1 FROM parts_vendors WHERE id = p_parts_vendor AND shop_id = v_shop;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Parts vendor not found'; END IF;
  END IF;
  IF tgt.requires_parts_vendor AND o.parts_vendor_id IS NULL AND p_parts_vendor IS NULL THEN
    RAISE EXCEPTION 'PARTS_VENDOR_REQUIRED' USING DETAIL = 'Parts vendor required for this status';
  END IF;

  -- Leaving the inspection step forward requires the inspection to have been sent to the customer.
  IF cur.status_code = 'DVI_INSPECTION' AND tgt.step_order > cur.step_order
     AND NOT EXISTS (SELECT 1 FROM dvi_inspections d WHERE d.repair_order_id = o.id
       AND d.version = (SELECT max(version) FROM dvi_inspections WHERE repair_order_id=o.id)
       AND (d.share_opened_at IS NOT NULL OR d.customer_viewed_at IS NOT NULL OR d.customer_authorized_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'DVI_NOT_SENT' USING DETAIL = 'Share the published inspection with the customer before moving on';
  END IF;
  IF coalesce((v_flags->>'require_dvi')::boolean, false) AND tgt.requires_dvi_complete AND o.dvi_status <> 'approved' THEN
    RAISE EXCEPTION 'DVI_REQUIRED' USING DETAIL = 'Digital vehicle inspection must be approved before entering this status';
  END IF;
  IF p_qc_signoff AND NOT has_permission('qc.signoff') THEN RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'You cannot sign off quality control'; END IF;
  IF tgt.requires_qc_signoff AND tgt.is_terminal AND NOT (o.qc_status = 'passed' OR p_qc_signoff) THEN
    RAISE EXCEPTION 'QC_SIGNOFF_REQUIRED' USING DETAIL = 'Quality control sign-off required to complete this order';
  END IF;

  -- Technician and bay assignment (asked for when starting labor).
  v_tech := o.assigned_technician_id;
  v_bay := o.bay_id;
  IF p_technician IS NOT NULL OR p_bay IS NOT NULL THEN
    IF NOT has_permission('ro.assign_bay') THEN RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'You cannot assign technicians or bays'; END IF;
  END IF;
  IF p_technician IS NOT NULL THEN
    PERFORM 1 FROM profiles WHERE id = p_technician AND shop_id = v_shop AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Technician not found'; END IF;
    v_tech := p_technician;
  END IF;
  IF p_bay IS NOT NULL THEN
    PERFORM 1 FROM bays WHERE id = p_bay AND shop_id = v_shop FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Bay not found'; END IF;
    SELECT ro.ro_number INTO v_occ FROM repair_orders ro JOIN status_pipelines s ON s.id = ro.current_status_id
      WHERE ro.shop_id = v_shop AND ro.bay_id = p_bay AND ro.id <> o.id AND NOT ro.is_archived AND NOT s.is_terminal LIMIT 1;
    IF v_occ IS NOT NULL THEN RAISE EXCEPTION 'BAY_OCCUPIED' USING DETAIL = 'This bay is already occupied by RO #' || v_occ; END IF;
    v_bay := p_bay;
  END IF;
  IF tgt.status_code = 'IN_LABOR' AND v_tech IS NULL THEN
    RAISE EXCEPTION 'TECHNICIAN_REQUIRED' USING DETAIL = 'Assign a technician before starting work';
  END IF;

  v_eta := o.eta_due_at;
  IF coalesce(p_eta_minutes, 0) > 0 THEN v_eta := now() + make_interval(mins => p_eta_minutes);
  ELSIF tgt.default_duration_minutes > 0 THEN v_eta := now() + make_interval(mins => tgt.default_duration_minutes);
  END IF;
  v_vendor := coalesce(p_parts_vendor, o.parts_vendor_id);
  v_dvi := o.dvi_status;
  IF v_dvi = 'not_started' AND (tgt.status_code IN ('CHECKED_IN','DVI_INSPECTION') OR (cur.status_code = 'APPT' AND tgt.status_code <> 'APPT')) THEN
    v_dvi := 'in_progress';
  END IF;

  UPDATE repair_orders SET current_status_id = tgt.id, status_updated_at = now(), eta_due_at = v_eta,
    parts_vendor_id = v_vendor, qc_status = CASE WHEN p_qc_signoff THEN 'passed' ELSE qc_status END,
    dvi_status = v_dvi, assigned_technician_id = v_tech, bay_id = v_bay, row_version = row_version + 1
  WHERE id = o.id;

  INSERT INTO audit_events (shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (v_shop, o.id, auth.uid(), 'STATUS_TRANSITION', jsonb_build_object('fromStatusId', o.current_status_id, 'toStatusId', tgt.id,
    'durationSeconds', greatest(v_elapsed, 0), 'notes', p_notes, 'partsVendorId', v_vendor,
    'technicianId', v_tech, 'bayId', v_bay));

  RETURN jsonb_build_object('orderId', o.id, 'statusCode', tgt.status_code, 'isTerminal', tgt.is_terminal,
    'version', o.row_version + 1, 'customerId', o.customer_id);
END $$;

REVOKE EXECUTE ON FUNCTION public.transition_order(uuid, uuid, int, int, uuid, boolean, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_order(uuid, uuid, int, int, uuid, boolean, text, uuid, uuid) TO authenticated, service_role;
-- Additive repair. Deploy together with the server-only portal client.
-- Keep all historical migrations intact; this repository uses Drizzle's journal.
REVOKE EXECUTE ON FUNCTION public.portal_get(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.portal_authorize_public(text, jsonb, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.consume_api_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_get(text), public.consume_api_rate_limit(text, text, integer, integer) TO service_role;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('dvi-media','dvi-media',false,20971520,ARRAY['image/jpeg','image/png','image/webp','video/mp4'])
ON CONFLICT(id) DO UPDATE SET public=false,file_size_limit=20971520,allowed_mime_types=EXCLUDED.allowed_mime_types;

ALTER TABLE public.dvi_media ADD COLUMN original_storage_key text;
CREATE UNIQUE INDEX idx_dvi_media_original ON public.dvi_media(original_storage_key) WHERE original_storage_key IS NOT NULL;

-- Clients edit finding content, never customer decisions. The trigger below
-- serializes content/media changes with publishing and authorizing the parent.
REVOKE UPDATE ON public.dvi_items FROM authenticated;
GRANT UPDATE (id, shop_id, dvi_id, category, title, condition, technician_notes, estimated_cost) ON public.dvi_items TO authenticated;
CREATE OR REPLACE FUNCTION public.guard_inspection_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_dvi uuid;
  v_shop uuid;
  d dvi_inspections%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME = 'dvi_items' THEN
    v_dvi := CASE WHEN TG_OP = 'DELETE' THEN OLD.dvi_id ELSE NEW.dvi_id END;
    v_shop := CASE WHEN TG_OP = 'DELETE' THEN OLD.shop_id ELSE NEW.shop_id END;
    IF TG_OP = 'UPDATE' THEN
      IF (NEW.id, NEW.shop_id, NEW.dvi_id) IS DISTINCT FROM (OLD.id, OLD.shop_id, OLD.dvi_id) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'Finding ownership cannot be changed';
      END IF;
      -- Only the service-only authorization function has column privileges for this.
      IF (to_jsonb(NEW) - 'customer_approved' - 'updated_at') =
         (to_jsonb(OLD) - 'customer_approved' - 'updated_at') THEN
        RETURN NEW;
      END IF;
    ELSIF TG_OP = 'INSERT' AND NEW.customer_approved IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'Customer decisions require authorization';
    END IF;
  ELSE
    SELECT dvi_id, shop_id INTO v_dvi, v_shop FROM dvi_items
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.dvi_item_id ELSE NEW.dvi_item_id END;
    IF TG_OP = 'UPDATE' AND (NEW.id, NEW.shop_id, NEW.dvi_item_id) IS DISTINCT FROM (OLD.id, OLD.shop_id, OLD.dvi_item_id) THEN
      RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'Evidence ownership cannot be changed';
    END IF;
    IF TG_OP <> 'DELETE' AND (NEW.shop_id IS DISTINCT FROM v_shop
      OR split_part(NEW.storage_key, '/', 1) IS DISTINCT FROM v_shop::text
      OR (NEW.original_storage_key IS NOT NULL AND split_part(NEW.original_storage_key, '/', 1) IS DISTINCT FROM v_shop::text)) THEN
      RAISE EXCEPTION 'FORBIDDEN' USING DETAIL = 'Evidence must belong to this shop';
    END IF;
  END IF;
  SELECT * INTO d FROM dvi_inspections WHERE id = v_dvi FOR UPDATE;
  IF NOT FOUND OR d.shop_id IS DISTINCT FROM v_shop THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF d.sent_at IS NOT NULL OR d.customer_authorized_at IS NOT NULL THEN
    RAISE EXCEPTION 'INSPECTION_PUBLISHED' USING DETAIL = 'Published evidence is locked. Create a new estimate version for changes.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_inspection_evidence() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_finding BEFORE INSERT OR UPDATE OR DELETE ON public.dvi_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_inspection_evidence();
CREATE TRIGGER protect_media BEFORE INSERT OR UPDATE OR DELETE ON public.dvi_media
  FOR EACH ROW EXECUTE FUNCTION public.guard_inspection_evidence();

-- Applied even to privileged cleanup jobs: published objects cannot be replaced
-- or removed. Lock in the same order as publication before deciding.
CREATE OR REPLACE FUNCTION public.guard_inspection_object()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d dvi_inspections%ROWTYPE;
BEGIN
  IF OLD.bucket_id = 'dvi-media' THEN
    FOR d IN SELECT di.* FROM dvi_inspections di WHERE di.id IN (
      SELECT i.dvi_id FROM dvi_items i JOIN dvi_media m ON m.dvi_item_id = i.id
      WHERE m.storage_key = OLD.name OR m.original_storage_key = OLD.name
    ) ORDER BY di.id FOR UPDATE LOOP
      IF d.sent_at IS NOT NULL OR d.customer_authorized_at IS NOT NULL THEN
        RAISE EXCEPTION 'INSPECTION_PUBLISHED' USING DETAIL = 'Published photo evidence cannot be removed or replaced';
      END IF;
    END LOOP;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_inspection_object() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_inspection_object BEFORE UPDATE OR DELETE ON storage.objects
  FOR EACH ROW EXECUTE FUNCTION public.guard_inspection_object();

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

  SELECT * INTO d FROM public.dvi_inspections WHERE id = v_id FOR UPDATE;
  IF d.access_token_hash IS DISTINCT FROM encode(extensions.digest(p_token, 'sha256'), 'hex')
    OR d.access_token_expires_at <= now() THEN
    RAISE EXCEPTION 'PORTAL_LINK_INVALID';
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


-- Keep the old name as a restricted compatibility wrapper, with one validation path.
CREATE OR REPLACE FUNCTION public.portal_authorize_public(
  p_token text, p_decisions jsonb, p_signature_data_url text, p_ip text, p_ua text, p_consent text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public.portal_authorize(p_token, p_decisions, p_signature_data_url, p_ip, p_ua, p_consent)
$$;
REVOKE ALL ON FUNCTION public.portal_authorize_public(text, jsonb, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_authorize_public(text, jsonb, text, text, text, text) TO service_role;
CREATE OR REPLACE FUNCTION public.portal_get(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  d dvi_inspections%ROWTYPE;
  v_id uuid := portal_resolve(p_token);
  v_items jsonb;
  v_vehicle text;
  v_ro_number text;
  v_customer_name text;
  v_shop_name text;
  v_shop_phone text;
BEGIN
  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO d FROM dvi_inspections WHERE id = v_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF d.customer_viewed_at IS NULL THEN
    UPDATE dvi_inspections
    SET customer_viewed_at = now()
    WHERE id = d.id AND customer_viewed_at IS NULL;
  END IF;

  SELECT
    ro.ro_number,
    ro.customer_first_name,
    concat_ws(' ', ro.vehicle_year::text, ro.vehicle_make, ro.vehicle_model)
  INTO v_ro_number, v_customer_name, v_vehicle
  FROM board_orders ro
  WHERE ro.id = d.repair_order_id;

  SELECT name, phone_number
  INTO v_shop_name, v_shop_phone
  FROM shops
  WHERE id = d.shop_id;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', i.id,
        'category', i.category,
        'title', i.title,
        'condition', i.condition,
        'notes', i.technician_notes,
        'estimatedCostCents', CASE WHEN i.estimated_cost IS NULL THEN NULL ELSE round(i.estimated_cost * 100)::bigint END,
        'customerApproved', i.customer_approved,
        'media', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', m.id, 'storageKey', m.storage_key, 'originalStorageKey', m.original_storage_key,
          'type', m.media_type
        ) ORDER BY m.created_at) FROM dvi_media m WHERE m.dvi_item_id = i.id AND m.shop_id = d.shop_id), '[]'::jsonb)
      )
      ORDER BY i.created_at
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM dvi_items i
  WHERE i.dvi_id = d.id;

  RETURN jsonb_build_object(
    'shop', jsonb_build_object('name', coalesce(v_shop_name, ''), 'phone', v_shop_phone),
    'customerName', coalesce(v_customer_name, ''),
    'vehicle', coalesce(v_vehicle, ''),
    'roNumber', coalesce(v_ro_number, ''),
    'authorizedAt', d.customer_authorized_at,
    'items', v_items
  );
END $$;


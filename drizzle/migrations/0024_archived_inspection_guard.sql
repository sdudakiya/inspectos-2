-- Apply after 0023. Preserve existing inspections, evidence and portal history.
CREATE OR REPLACE FUNCTION public.dvi_start(p_order uuid, p_template uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := require_permission('dvi.edit');
  o repair_orders%ROWTYPE;
  cur status_pipelines%ROWTYPE;
  tgt status_pipelines%ROWTYPE;
  v_flags jsonb;
  v_tpl uuid;
  v_dvi uuid;
  v_move boolean := false;
BEGIN
  SELECT * INTO o FROM repair_orders WHERE id = p_order AND shop_id = v_shop FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Repair order not found';
  END IF;

  IF o.is_archived THEN
    RAISE EXCEPTION 'ORDER_ARCHIVED' USING DETAIL = 'Archived inspections are read-only.';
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

  SELECT * INTO cur FROM status_pipelines WHERE id = o.current_status_id;
  SELECT * INTO tgt FROM status_pipelines WHERE shop_id = v_shop AND status_code = 'DVI_INSPECTION' ORDER BY step_order LIMIT 1;
  SELECT feature_flags INTO v_flags FROM shops WHERE id = v_shop;

  v_move := NOT o.is_archived
    AND cur.id IS NOT NULL
    AND NOT cur.is_terminal
    AND tgt.id IS NOT NULL
    AND cur.step_order < tgt.step_order
    AND has_permission('ro.transition')
    AND NOT (coalesce((v_flags->>'require_dvi')::boolean, false) AND tgt.requires_dvi_complete AND o.dvi_status <> 'approved')
    AND NOT (tgt.requires_parts_vendor AND o.parts_vendor_id IS NULL);

  IF v_move OR o.dvi_status = 'not_started' THEN
    UPDATE repair_orders
    SET dvi_status = CASE WHEN dvi_status = 'not_started' THEN 'in_progress' ELSE dvi_status END,
        current_status_id = CASE WHEN v_move THEN tgt.id ELSE current_status_id END,
        status_updated_at = CASE WHEN v_move THEN now() ELSE status_updated_at END,
        row_version = row_version + 1
    WHERE id = o.id;
  END IF;

  IF v_move THEN
    INSERT INTO audit_events (shop_id, repair_order_id, user_id, event_type, payload)
    VALUES (
      v_shop,
      o.id,
      auth.uid(),
      'STATUS_TRANSITION',
      jsonb_build_object(
        'fromStatusId', o.current_status_id,
        'toStatusId', tgt.id,
        'durationSeconds', greatest(floor(extract(epoch FROM (now() - o.status_updated_at))), 0),
        'notes', 'Inspection started',
        'partsVendorId', o.parts_vendor_id,
        'technicianId', o.assigned_technician_id,
        'bayId', o.bay_id
      )
    );
  END IF;

  RETURN v_dvi;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.save_dvi_item(
  p_dvi uuid,p_category text,p_title text,p_condition text,p_notes text,p_cost numeric,
  p_item uuid DEFAULT NULL,p_expected_updated_at timestamptz DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('dvi.edit'); d dvi_inspections%ROWTYPE; i dvi_items%ROWTYPE; v_id uuid; archived boolean;
BEGIN
  -- Lock the parent before the inspection, matching publication and archiving.
  SELECT ro.is_archived INTO archived FROM repair_orders ro
    JOIN dvi_inspections di ON di.repair_order_id = ro.id AND di.shop_id = ro.shop_id
    WHERE di.id = p_dvi AND ro.shop_id = v_shop FOR SHARE OF ro;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF archived THEN
    RAISE EXCEPTION 'ORDER_ARCHIVED' USING DETAIL = 'Archived inspections are read-only.';
  END IF;
  SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi AND shop_id=v_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF d.sent_at IS NOT NULL THEN RAISE EXCEPTION 'INSPECTION_PUBLISHED'; END IF;
  IF length(btrim(coalesce(p_category,''))) NOT BETWEEN 1 AND 100
    OR length(btrim(coalesce(p_title,''))) NOT BETWEEN 1 AND 200
    OR length(coalesce(p_notes,'')) > 4000 OR p_condition NOT IN ('red','yellow','green')
    OR p_cost < 0 OR p_cost > 99999999.99 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Check the finding title, condition, notes and estimate';
  END IF;
  IF p_condition <> 'green' AND (SELECT count(*) FROM dvi_items WHERE dvi_id=d.id AND condition<>'green' AND id IS DISTINCT FROM p_item)>=200
     AND NOT EXISTS(SELECT 1 FROM dvi_items WHERE dvi_id=d.id AND id=p_item AND condition<>'green') THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='At most 200 recommendations can be authorized per estimate';
  END IF;
  IF p_condition='green' THEN p_cost:=NULL; END IF;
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dvi_send(p_dvi uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s uuid:=require_permission('dvi.send'); d dvi_inspections%ROWTYPE; archived boolean;
BEGIN
 SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi AND shop_id=s;
 IF d.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 SELECT is_archived INTO archived FROM repair_orders WHERE id=d.repair_order_id AND shop_id=s FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF archived THEN RAISE EXCEPTION 'ORDER_ARCHIVED' USING DETAIL='Archived inspections are read-only.'; END IF;
 SELECT * INTO d FROM dvi_inspections WHERE id=p_dvi FOR UPDATE;
 IF d.sent_at IS NULL AND (d.submitted_at IS NULL OR d.reviewed_at IS NULL) THEN RAISE EXCEPTION 'REVIEW_REQUIRED' USING DETAIL='Submit the inspection and record advisor review before publishing'; END IF;
 IF (SELECT count(*) FROM dvi_items WHERE dvi_id=d.id AND condition<>'green')>200 THEN
 RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Reduce this estimate to 200 recommendations before publishing'; END IF;
 RETURN dvi_send_before_review(p_dvi);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_inspection_object()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d dvi_inspections%ROWTYPE; archived boolean;
BEGIN
  IF OLD.bucket_id = 'dvi-media' THEN
    FOR d IN SELECT di.* FROM dvi_inspections di WHERE di.id IN (
      SELECT i.dvi_id FROM dvi_items i JOIN dvi_media m ON m.dvi_item_id = i.id
      WHERE m.storage_key = OLD.name OR m.original_storage_key = OLD.name
    ) ORDER BY di.id FOR UPDATE LOOP
      SELECT is_archived INTO archived FROM repair_orders WHERE id=d.repair_order_id FOR SHARE NOWAIT;
      IF archived THEN
        RAISE EXCEPTION 'ORDER_ARCHIVED' USING DETAIL = 'Archived inspection photos are read-only.';
      END IF;
      IF d.sent_at IS NOT NULL OR d.customer_authorized_at IS NOT NULL THEN
        RAISE EXCEPTION 'INSPECTION_PUBLISHED' USING DETAIL = 'Published photo evidence cannot be removed or replaced';
      END IF;
    END LOOP;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Protect revisions, legacy submission, approval acknowledgment and direct
-- evidence writes. Portal reads may still record customer_viewed_at.
CREATE OR REPLACE FUNCTION public.guard_archived_inspection()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parent_id uuid;
  archived boolean;
BEGIN
  IF TG_TABLE_NAME = 'dvi_inspections' THEN
    parent_id := NEW.repair_order_id;
  ELSIF TG_TABLE_NAME = 'dvi_items' THEN
    SELECT repair_order_id INTO parent_id FROM dvi_inspections
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.dvi_id ELSE NEW.dvi_id END;
  ELSE
    SELECT di.repair_order_id INTO parent_id FROM dvi_items i
      JOIN dvi_inspections di ON di.id = i.dvi_id
      WHERE i.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.dvi_item_id ELSE NEW.dvi_item_id END;
  END IF;
  -- Row triggers can already hold child locks. Never wait in reverse order
  -- against a publisher that has locked the order first.
  SELECT is_archived INTO archived FROM repair_orders WHERE id = parent_id FOR SHARE NOWAIT;
  IF archived THEN
    RAISE EXCEPTION 'ORDER_ARCHIVED' USING DETAIL = 'Archived inspections are read-only.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'STALE_VERSION' USING DETAIL = 'Order is changing. Refresh and retry.';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guard_archived_inspection() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
DROP TRIGGER IF EXISTS archived_inspection_guard ON public.dvi_inspections;
--> statement-breakpoint
CREATE TRIGGER archived_inspection_guard BEFORE INSERT OR UPDATE OF submitted_at, reviewed_at, sent_at, share_opened_at, advisor_acknowledged_at
  ON public.dvi_inspections FOR EACH ROW EXECUTE FUNCTION public.guard_archived_inspection();
--> statement-breakpoint
DROP TRIGGER IF EXISTS archived_inspection_guard ON public.dvi_items;
--> statement-breakpoint
CREATE TRIGGER archived_inspection_guard BEFORE INSERT OR UPDATE OR DELETE
  ON public.dvi_items FOR EACH ROW EXECUTE FUNCTION public.guard_archived_inspection();
--> statement-breakpoint
DROP TRIGGER IF EXISTS archived_inspection_guard ON public.dvi_media;
--> statement-breakpoint
CREATE TRIGGER archived_inspection_guard BEFORE INSERT OR UPDATE OR DELETE
  ON public.dvi_media FOR EACH ROW EXECUTE FUNCTION public.guard_archived_inspection();

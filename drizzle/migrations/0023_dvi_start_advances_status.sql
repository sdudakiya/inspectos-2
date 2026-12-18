-- Advance pre-inspection repair orders into Digital Inspection when starting DVI.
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

REVOKE EXECUTE ON FUNCTION public.dvi_start(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dvi_start(uuid, uuid) TO authenticated;

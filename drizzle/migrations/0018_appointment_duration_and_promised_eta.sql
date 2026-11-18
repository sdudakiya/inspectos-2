-- Relax appointments check constraint from rigid 12 hours to 90 days,
-- allowing drop-off appointments to specify multi-day promised completion/pickup dates.
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_check
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '90 days');

-- Update quick_add_order to support direct etaDueAt timestamp alongside etaMinutes
CREATE OR REPLACE FUNCTION public.quick_add_order(p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := require_permission('ro.create');
  c jsonb := p->'customer'; v jsonb := p->'vehicle';
  v_cust uuid := nullif(c->>'id', '')::uuid;
  v_veh uuid := nullif(v->>'id', '')::uuid;
  v_status uuid; v_ro uuid; v_num bigint;
  v_eta timestamptz;
BEGIN
  IF v_cust IS NOT NULL THEN
    PERFORM 1 FROM customers WHERE id = v_cust AND shop_id = v_shop;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Customer not found'; END IF;
  ELSE
    IF coalesce(trim(c->>'firstName'), '') = '' OR coalesce(trim(c->>'lastName'), '') = '' OR coalesce(trim(c->>'phoneMobile'), '') = '' THEN
      RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Customer first name, last name and mobile phone are required';
    END IF;
    SELECT id INTO v_cust FROM customers WHERE shop_id = v_shop AND phone_mobile = c->>'phoneMobile' AND lower(last_name) = lower(c->>'lastName') LIMIT 1;
    IF v_cust IS NULL THEN
      INSERT INTO customers (shop_id, first_name, last_name, phone_mobile, email, whatsapp_opt_in, whatsapp_opt_in_at, whatsapp_opt_in_source)
      VALUES (v_shop, trim(c->>'firstName'), trim(c->>'lastName'), c->>'phoneMobile', nullif(c->>'email', ''),
        coalesce((c->>'whatsappOptIn')::boolean, false),
        CASE WHEN coalesce((c->>'whatsappOptIn')::boolean, false) THEN now() END,
        CASE WHEN coalesce((c->>'whatsappOptIn')::boolean, false) THEN 'verbal' END)
      RETURNING id INTO v_cust;
    END IF;
  END IF;

  IF v_veh IS NOT NULL THEN
    PERFORM 1 FROM vehicles WHERE id = v_veh AND shop_id = v_shop AND customer_id = v_cust;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Vehicle not found'; END IF;
  ELSE
    IF nullif(v->>'vin', '') IS NOT NULL THEN
      SELECT id INTO v_veh FROM vehicles WHERE shop_id = v_shop AND customer_id = v_cust AND vin = upper(v->>'vin') LIMIT 1;
    END IF;
    IF v_veh IS NULL THEN
      IF nullif(v->>'year', '') IS NULL OR coalesce(trim(v->>'make'), '') = '' OR coalesce(trim(v->>'model'), '') = '' THEN
        RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Vehicle year, make and model are required';
      END IF;
      INSERT INTO vehicles (shop_id, customer_id, vin, year, make, model, license_plate, odometer_in)
      VALUES (v_shop, v_cust, nullif(upper(v->>'vin'), ''), (v->>'year')::int, trim(v->>'make'), trim(v->>'model'), nullif(upper(v->>'licensePlate'), ''), nullif(v->>'odometerIn', '')::int)
      RETURNING id INTO v_veh;
    END IF;
  END IF;

  SELECT id INTO v_status FROM status_pipelines WHERE shop_id = v_shop AND status_code = 'CHECKED_IN';
  IF v_status IS NULL THEN
    SELECT id INTO v_status FROM status_pipelines WHERE shop_id = v_shop AND NOT is_terminal ORDER BY step_order LIMIT 1;
  END IF;
  IF v_status IS NULL THEN RAISE EXCEPTION 'INTERNAL' USING DETAIL = 'Shop has no status pipeline'; END IF;

  UPDATE ro_sequences SET next_value = next_value + 1 WHERE shop_id = v_shop RETURNING next_value - 1 INTO v_num;
  IF v_num IS NULL THEN RAISE EXCEPTION 'INTERNAL' USING DETAIL = 'RO sequence missing for shop'; END IF;

  -- Calculate Promised / ETA due timestamp: prioritize explicit etaDueAt, fallback to etaMinutes
  v_eta := coalesce(
    nullif(p->>'etaDueAt', '')::timestamptz,
    CASE WHEN nullif(p->>'etaMinutes', '')::int > 0 THEN now() + make_interval(mins => (p->>'etaMinutes')::int) END
  );

  INSERT INTO repair_orders (shop_id, customer_id, vehicle_id, ro_number, concern, keytag, current_status_id, wait_type, eta_due_at, service_advisor_id, created_by, dvi_status)
  VALUES (v_shop, v_cust, v_veh, v_num::text, nullif(p->>'concern', ''), nullif(p->>'keytag', ''), v_status,
    coalesce(nullif(p->>'waitType', ''), 'dropoff'),
    v_eta,
    auth.uid(), auth.uid(), 'in_progress')
  RETURNING id INTO v_ro;

  INSERT INTO audit_events (shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (v_shop, v_ro, auth.uid(), 'RO_CREATED', jsonb_build_object('roNumber', v_num::text));

  RETURN v_ro;
END $$;

-- Upgrade quick_add_order with multi-attribute customer & vehicle deduplication:
-- Matches existing customers by phone, license plate, email, or name.
-- Matches existing vehicles by license plate, VIN, or customer garage instead of creating duplicates.
-- Links and completes appointments directly when checking in.

CREATE OR REPLACE FUNCTION public.quick_add_order(p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shop uuid := require_permission('ro.create');
  c jsonb := p->'customer';
  v jsonb := p->'vehicle';
  v_cust uuid := nullif(c->>'id', '')::uuid;
  v_veh uuid := nullif(v->>'id', '')::uuid;
  v_status uuid;
  v_ro uuid;
  v_num bigint;
  v_eta timestamptz;
  v_phone_digits text;
BEGIN
  -- 1. Resolve Customer if not explicitly provided
  IF v_cust IS NOT NULL THEN
    PERFORM 1 FROM customers WHERE id = v_cust AND shop_id = v_shop;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Customer not found'; END IF;
  ELSE
    -- A) Try matching by vehicle license plate first (if plate belongs to a known car in shop)
    IF nullif(trim(coalesce(v->>'licensePlate', '')), '') IS NOT NULL THEN
      SELECT customer_id, id INTO v_cust, v_veh
      FROM vehicles
      WHERE shop_id = v_shop
        AND upper(replace(license_plate, ' ', '')) = upper(replace(trim(v->>'licensePlate'), ' ', ''))
      ORDER BY updated_at DESC
      LIMIT 1;
    END IF;

    -- B) Try matching by VIN if provided
    IF v_cust IS NULL AND nullif(trim(coalesce(v->>'vin', '')), '') IS NOT NULL THEN
      SELECT customer_id, id INTO v_cust, v_veh
      FROM vehicles
      WHERE shop_id = v_shop
        AND upper(trim(vin)) = upper(trim(v->>'vin'))
      ORDER BY updated_at DESC
      LIMIT 1;
    END IF;

    -- C) Try matching by Phone number (exact or last 10 digits)
    IF v_cust IS NULL AND nullif(trim(coalesce(c->>'phoneMobile', '')), '') IS NOT NULL THEN
      v_phone_digits := regexp_replace(c->>'phoneMobile', '\D', '', 'g');
      SELECT id INTO v_cust
      FROM customers
      WHERE shop_id = v_shop
        AND (
          phone_mobile = trim(c->>'phoneMobile')
          OR (length(v_phone_digits) >= 7 AND right(regexp_replace(phone_mobile, '\D', '', 'g'), 10) = right(v_phone_digits, 10))
        )
      ORDER BY updated_at DESC
      LIMIT 1;
    END IF;

    -- D) Try matching by Email
    IF v_cust IS NULL AND nullif(trim(coalesce(c->>'email', '')), '') IS NOT NULL THEN
      SELECT id INTO v_cust
      FROM customers
      WHERE shop_id = v_shop
        AND lower(trim(email)) = lower(trim(c->>'email'))
      ORDER BY updated_at DESC
      LIMIT 1;
    END IF;

    -- E) Try matching by Name (first name + last name)
    IF v_cust IS NULL AND nullif(trim(coalesce(c->>'firstName', '')), '') IS NOT NULL THEN
      SELECT id INTO v_cust
      FROM customers
      WHERE shop_id = v_shop
        AND (
          (lower(trim(first_name)) = lower(trim(c->>'firstName'))
           AND (nullif(trim(coalesce(c->>'lastName', '')), '') IS NULL OR lower(trim(last_name)) = lower(trim(c->>'lastName'))))
          OR lower(trim(concat_ws(' ', first_name, last_name))) = lower(trim(concat_ws(' ', c->>'firstName', c->>'lastName')))
        )
      ORDER BY updated_at DESC
      LIMIT 1;
    END IF;

    -- F) If still not found, create new customer
    IF v_cust IS NULL THEN
      IF coalesce(trim(c->>'firstName'), '') = '' OR coalesce(trim(c->>'phoneMobile'), '') = '' THEN
        RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Customer first name and mobile phone are required';
      END IF;
      INSERT INTO customers (shop_id, first_name, last_name, phone_mobile, email, whatsapp_opt_in, whatsapp_opt_in_at, whatsapp_opt_in_source)
      VALUES (
        v_shop,
        trim(c->>'firstName'),
        coalesce(nullif(trim(c->>'lastName'), ''), ''),
        trim(c->>'phoneMobile'),
        nullif(trim(c->>'email'), ''),
        coalesce((c->>'whatsappOptIn')::boolean, false),
        CASE WHEN coalesce((c->>'whatsappOptIn')::boolean, false) THEN now() END,
        CASE WHEN coalesce((c->>'whatsappOptIn')::boolean, false) THEN 'verbal' END
      )
      RETURNING id INTO v_cust;
    END IF;
  END IF;

  -- 2. Resolve Vehicle if not explicitly provided
  IF v_veh IS NOT NULL THEN
    PERFORM 1 FROM vehicles WHERE id = v_veh AND shop_id = v_shop;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Vehicle not found'; END IF;
    -- Ensure vehicle is linked to the resolved customer
    UPDATE vehicles
    SET customer_id = v_cust,
        odometer_in = coalesce(nullif(v->>'odometerIn', '')::int, odometer_in),
        updated_at = now()
    WHERE id = v_veh;
  ELSE
    -- A) Try matching by license plate for this customer
    IF nullif(trim(coalesce(v->>'licensePlate', '')), '') IS NOT NULL THEN
      SELECT id INTO v_veh
      FROM vehicles
      WHERE shop_id = v_shop
        AND customer_id = v_cust
        AND upper(replace(license_plate, ' ', '')) = upper(replace(trim(v->>'licensePlate'), ' ', ''))
      LIMIT 1;
    END IF;

    -- B) Try matching by VIN for this customer
    IF v_veh IS NULL AND nullif(trim(coalesce(v->>'vin', '')), '') IS NOT NULL THEN
      SELECT id INTO v_veh
      FROM vehicles
      WHERE shop_id = v_shop
        AND customer_id = v_cust
        AND upper(trim(vin)) = upper(trim(v->>'vin'))
      LIMIT 1;
    END IF;

    -- C) If customer only has 1 vehicle in their garage, reuse that vehicle
    IF v_veh IS NULL AND (SELECT count(*) FROM vehicles WHERE shop_id = v_shop AND customer_id = v_cust) = 1 THEN
      SELECT id INTO v_veh
      FROM vehicles
      WHERE shop_id = v_shop AND customer_id = v_cust
      LIMIT 1;
    END IF;

    -- D) If car with this license plate exists anywhere in the shop, re-associate to customer
    IF v_veh IS NULL AND nullif(trim(coalesce(v->>'licensePlate', '')), '') IS NOT NULL THEN
      SELECT id INTO v_veh
      FROM vehicles
      WHERE shop_id = v_shop
        AND upper(replace(license_plate, ' ', '')) = upper(replace(trim(v->>'licensePlate'), ' ', ''))
      ORDER BY updated_at DESC
      LIMIT 1;
      IF v_veh IS NOT NULL THEN
        UPDATE vehicles SET customer_id = v_cust, updated_at = now() WHERE id = v_veh;
      END IF;
    END IF;

    -- E) If still not found, create new vehicle record
    IF v_veh IS NULL THEN
      IF nullif(v->>'year', '') IS NULL OR coalesce(trim(v->>'make'), '') = '' OR coalesce(trim(v->>'model'), '') = '' THEN
        RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'Vehicle year, make and model are required';
      END IF;
      INSERT INTO vehicles (shop_id, customer_id, vin, year, make, model, license_plate, odometer_in)
      VALUES (
        v_shop,
        v_cust,
        nullif(upper(trim(v->>'vin')), ''),
        (v->>'year')::int,
        trim(v->>'make'),
        trim(v->>'model'),
        nullif(upper(trim(v->>'licensePlate')), ''),
        nullif(v->>'odometerIn', '')::int
      )
      RETURNING id INTO v_veh;
    ELSE
      -- Update odometer and details if provided
      UPDATE vehicles
      SET odometer_in = coalesce(nullif(v->>'odometerIn', '')::int, odometer_in),
          updated_at = now()
      WHERE id = v_veh;
    END IF;
  END IF;

  SELECT id INTO v_status FROM status_pipelines WHERE shop_id = v_shop AND status_code = 'CHECKED_IN';
  IF v_status IS NULL THEN
    SELECT id INTO v_status FROM status_pipelines WHERE shop_id = v_shop AND NOT is_terminal ORDER BY step_order LIMIT 1;
  END IF;
  IF v_status IS NULL THEN RAISE EXCEPTION 'INTERNAL' USING DETAIL = 'Shop has no status pipeline'; END IF;

  UPDATE ro_sequences SET next_value = next_value + 1 WHERE shop_id = v_shop RETURNING next_value - 1 INTO v_num;
  IF v_num IS NULL THEN RAISE EXCEPTION 'INTERNAL' USING DETAIL = 'RO sequence missing for shop'; END IF;

  v_eta := coalesce(
    nullif(p->>'etaDueAt', '')::timestamptz,
    CASE WHEN nullif(p->>'etaMinutes', '')::int > 0 THEN now() + make_interval(mins => (p->>'etaMinutes')::int) END
  );

  INSERT INTO repair_orders (shop_id, customer_id, vehicle_id, ro_number, concern, keytag, current_status_id, wait_type, eta_due_at, service_advisor_id, created_by, dvi_status)
  VALUES (
    v_shop, v_cust, v_veh, v_num::text, nullif(p->>'concern', ''), nullif(p->>'keytag', ''), v_status,
    coalesce(nullif(p->>'waitType', ''), 'dropoff'),
    v_eta,
    auth.uid(), auth.uid(), 'in_progress'
  )
  RETURNING id INTO v_ro;

  -- 3. If checking in an appointment, link and mark appointment completed
  IF nullif(p->>'appointmentId', '') IS NOT NULL THEN
    UPDATE appointments
    SET state = 'completed',
        repair_order_id = v_ro
    WHERE id = (p->>'appointmentId')::uuid AND shop_id = v_shop;
  END IF;

  INSERT INTO audit_events (shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (v_shop, v_ro, auth.uid(), 'RO_CREATED', jsonb_build_object('roNumber', v_num::text));

  RETURN v_ro;
END $$;

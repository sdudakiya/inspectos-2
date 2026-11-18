-- Allow authenticated staff members to update their own first and last name
GRANT UPDATE (first_name, last_name) ON public.profiles TO authenticated;

-- Dedicated SECURITY DEFINER function to update a user's own profile name
CREATE OR REPLACE FUNCTION public.update_profile_name(p_first_name text, p_last_name text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF length(btrim(coalesce(p_first_name, ''))) < 1 THEN
    RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL = 'First name cannot be empty';
  END IF;
  UPDATE public.profiles
  SET first_name = btrim(p_first_name),
      last_name = btrim(coalesce(p_last_name, ''))
  WHERE id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Profile not found';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.update_profile_name(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_profile_name(text, text) TO authenticated;

-- Dedicated SECURITY DEFINER function to assign/reassign a service advisor on an order
CREATE OR REPLACE FUNCTION public.assign_advisor(p_order uuid, p_advisor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_shop uuid := require_permission('ro.transition');
BEGIN
  IF p_advisor IS NOT NULL THEN
    PERFORM 1 FROM profiles WHERE id = p_advisor AND shop_id = v_shop AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Advisor not found'; END IF;
  END IF;
  UPDATE repair_orders SET service_advisor_id = p_advisor, row_version = row_version + 1
  WHERE id = p_order AND shop_id = v_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING DETAIL = 'Repair order not found'; END IF;
  INSERT INTO audit_events(shop_id, repair_order_id, user_id, event_type, payload)
  VALUES (v_shop, p_order, auth.uid(), 'ADVISOR_ASSIGNED', jsonb_build_object('advisorId', p_advisor));
END $$;
REVOKE ALL ON FUNCTION public.assign_advisor(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_advisor(uuid, uuid) TO authenticated;

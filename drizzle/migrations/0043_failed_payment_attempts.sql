CREATE TABLE public.payment_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 shop_id uuid NOT NULL REFERENCES public.shops(id),
 invoice_id uuid NOT NULL REFERENCES public.invoices(id),
 amount_cents bigint NOT NULL CHECK(amount_cents>0),
 method text NOT NULL CHECK(method IN ('cash','card','bank','upi','other')),
 reference text NOT NULL DEFAULT '' CHECK(length(btrim(reference))<=200),
 failure_reason text NOT NULL CHECK(length(btrim(failure_reason)) BETWEEN 3 AND 1000),
 request_id uuid NOT NULL,
 recorded_by uuid NOT NULL REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(shop_id,recorded_by,request_id)
);
CREATE INDEX payment_attempts_invoice ON public.payment_attempts(shop_id,invoice_id,created_at);
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_attempts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.payment_attempts TO authenticated;
CREATE POLICY payment_attempts_read ON public.payment_attempts FOR SELECT TO authenticated
 USING(shop_id=(SELECT current_shop_id()) AND has_permission('reports.shop'));
--> statement-breakpoint

CREATE FUNCTION public.record_failed_payment_attempt(
 p_order uuid,p_invoice uuid,p_request_id uuid,p_amount_cents bigint,
 p_method text,p_reference text,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s uuid:=require_permission('reports.shop'); inv public.invoices%ROWTYPE;
 prior public.payment_attempts%ROWTYPE; net bigint; result_id uuid;
BEGIN
 IF auth.uid() IS NULL OR p_order IS NULL OR p_invoice IS NULL OR p_request_id IS NULL OR
    p_amount_cents IS NULL OR p_amount_cents<=0 OR p_method IS NULL OR p_method NOT IN ('cash','card','bank','upi','other') OR
    length(btrim(coalesce(p_reference,'')))>200 OR
    length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 1000 THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Enter a valid amount, method, optional reference and failure reason.';
 END IF;
 SELECT * INTO inv FROM public.invoices WHERE id=p_invoice AND shop_id=s FOR UPDATE;
 IF inv.id IS NULL OR inv.repair_order_id<>p_order THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text||':'||auth.uid()::text||':'||p_request_id::text,0));
 SELECT * INTO prior FROM public.payment_attempts
   WHERE shop_id=s AND recorded_by=auth.uid() AND request_id=p_request_id FOR UPDATE;
 IF FOUND THEN
   IF prior.invoice_id IS DISTINCT FROM p_invoice OR prior.amount_cents IS DISTINCT FROM p_amount_cents OR
      prior.method IS DISTINCT FROM p_method OR prior.reference IS DISTINCT FROM btrim(coalesce(p_reference,'')) OR
      prior.failure_reason IS DISTINCT FROM btrim(p_reason) THEN
     RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING DETAIL='This payment attempt request ID was already used with different details.';
   END IF;
   RETURN prior.id;
 END IF;
 IF inv.state<>'issued' THEN RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Only an issued invoice can have a payment attempt.'; END IF;
 SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_cents ELSE -amount_cents END),0)
   INTO net FROM public.payment_records WHERE invoice_id=inv.id;
 IF p_amount_cents>inv.total_cents-net THEN
   RAISE EXCEPTION 'VALIDATION_FAILED' USING DETAIL='Attempt amount cannot exceed the outstanding invoice balance.';
 END IF;
 INSERT INTO public.payment_attempts(shop_id,invoice_id,amount_cents,method,reference,failure_reason,request_id,recorded_by)
   VALUES(s,inv.id,p_amount_cents,p_method,btrim(coalesce(p_reference,'')),btrim(p_reason),p_request_id,auth.uid())
   RETURNING id INTO result_id;
 INSERT INTO public.audit_events(shop_id,repair_order_id,user_id,event_type,payload)
   VALUES(s,p_order,auth.uid(),'PAYMENT_ATTEMPT_FAILED',jsonb_build_object('invoiceId',p_invoice,
     'attemptId',result_id,'amountCents',p_amount_cents,'method',p_method,
     'reference',btrim(coalesce(p_reference,'')),'reason',btrim(p_reason)));
 RETURN result_id;
END $$;
REVOKE ALL ON FUNCTION public.record_failed_payment_attempt(uuid,uuid,uuid,bigint,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_failed_payment_attempt(uuid,uuid,uuid,bigint,text,text,text) TO authenticated;

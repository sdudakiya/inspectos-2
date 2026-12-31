\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF;
 RAISE NOTICE 'PASS: %',label;
END $$;
CREATE FUNCTION pg_temp.reject(query text,label text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN
   EXECUTE query;
 EXCEPTION WHEN OTHERS THEN
   IF SQLERRM<>expected THEN RAISE; END IF;
   RAISE NOTICE 'PASS: %',label;
   RETURN;
 END;
 RAISE EXCEPTION 'FAIL: % (call succeeded)',label;
END $$;
INSERT INTO auth.users(id,email,raw_user_meta_data)
 VALUES('92000000-0000-4000-8000-000000000010','offline-work@example.invalid','{"shop_name":"Offline work"}');
SET request.jwt.claim.sub='92000000-0000-4000-8000-000000000010';
SET ROLE authenticated;
SELECT current_shop_id() AS shop \gset
SELECT quick_add_order('{"customer":{"firstName":"Offline","lastName":"Work","phoneMobile":"+14155552670"},"vehicle":{"year":2021,"make":"Honda","model":"Civic"}}') AS order_id \gset
RESET ROLE;
INSERT INTO labor_entries(shop_id,repair_order_id,user_id,started_at)
 VALUES(:'shop',:'order_id','92000000-0000-4000-8000-000000000010',clock_timestamp());
SET ROLE authenticated;
SELECT gen_random_uuid() AS request \gset
SELECT operations_action_idempotent(:'request','clock_stop',:'order_id','{"note":"Offline shift ended"}') AS first_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'request','clock_stop',:'order_id','{"note":"Offline shift ended"}')=:'first_result'::jsonb,
 'retry returns the original labor result'
);
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 :'request','clock_stop',:'order_id','{"note":"Changed note"}'
),'repair request ID cannot be reused with changed details','IDEMPOTENCY_KEY_REUSED');
SELECT pg_temp.reject(
 'SELECT * FROM shop_admin.offline_work_action_receipts',
 'repair retry receipts are not directly readable by staff',
 'permission denied for schema shop_admin'
);
SELECT pg_temp.assert_true(
 NOT has_function_privilege('anon','public.operations_action_idempotent(uuid,text,uuid,jsonb)','EXECUTE')
 AND has_function_privilege('authenticated','public.operations_action_idempotent(uuid,text,uuid,jsonb)','EXECUTE')
 AND NOT has_function_privilege('service_role','public.operations_action_idempotent(uuid,text,uuid,jsonb)','EXECUTE'),
 'only authenticated staff can execute repair receipt RPC'
);
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 gen_random_uuid(),'task',:'order_id','{"state":"done"}'
),'unsupported repair action is rejected','VALIDATION_FAILED');
SELECT operations_action('vendor',NULL,'{"name":"Offline receipt supplier","phone":"+14155552671"}');
SELECT id AS vendor_id FROM parts_vendors WHERE shop_id=:'shop' AND name='Offline receipt supplier' LIMIT 1 \gset
SELECT gen_random_uuid() AS part_request_id \gset
SELECT operations_action_idempotent(:'part_request_id','part_create',:'order_id','{"title":"Offline brake pads","sku":"OFFLINE-PAD-1","quantity":2}') AS part_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'part_request_id','part_create',:'order_id','{"title":"Offline brake pads","sku":"OFFLINE-PAD-1","quantity":2}')=:'part_result'::jsonb
 AND (SELECT count(*)=1 FROM part_requests WHERE repair_order_id=:'order_id' AND sku='OFFLINE-PAD-1'),
 'part creation retry returns the original result without duplicating the request'
);
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 :'part_request_id','part_create',:'order_id','{"title":"Changed part","sku":"OFFLINE-PAD-1","quantity":2}'
),'part request ID cannot be reused with changed details','IDEMPOTENCY_KEY_REUSED');
UPDATE shops SET currency_code='USD' WHERE id=:'shop';
SELECT gen_random_uuid() AS invoice_request_id \gset
SELECT operations_action_idempotent(:'invoice_request_id','invoice',:'order_id',
 '{"number":"INV-OFFLINE-1","lines":[{"description":"Brake pads","quantity":1,"unitCents":24000}],"taxCents":0,"note":"Approved offline repair"}') AS invoice_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'invoice_request_id','invoice',:'order_id',
 '{"number":"INV-OFFLINE-1","lines":[{"description":"Brake pads","quantity":1,"unitCents":24000}],"taxCents":0,"note":"Approved offline repair"}')=:'invoice_result'::jsonb
 AND (SELECT count(*)=1 FROM invoices WHERE repair_order_id=:'order_id' AND number='INV-OFFLINE-1'),
 'invoice retry returns the original result without issuing a duplicate'
);
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 :'invoice_request_id','invoice',:'order_id','{"number":"INV-OFFLINE-2","lines":[{"description":"Brake pads","quantity":1,"unitCents":24000}],"taxCents":0,"note":"Changed invoice payload"}'
),'invoice request ID cannot be reused with changed details','IDEMPOTENCY_KEY_REUSED');
SELECT id AS invoice_id FROM invoices WHERE repair_order_id=:'order_id' AND number='INV-OFFLINE-1' \gset
SELECT gen_random_uuid() AS attempt_request_id \gset
SELECT record_failed_payment_attempt(:'order_id',:'invoice_id',:'attempt_request_id',1000,'cash','DECLINED','Card terminal declined payment') AS attempt_id \gset
SELECT pg_temp.assert_true(
 record_failed_payment_attempt(:'order_id',:'invoice_id',:'attempt_request_id',1000,'cash','DECLINED','Card terminal declined payment')=:'attempt_id'::uuid
 AND (SELECT count(*)=1 FROM payment_attempts WHERE invoice_id=:'invoice_id' AND request_id=:'attempt_request_id'),
 'failed payment retry returns the original attempt without duplicating it'
);
SELECT pg_temp.reject(format(
 'SELECT record_failed_payment_attempt(%L,%L,%L,%s,%L,%L,%L)',
 :'order_id',:'invoice_id',:'attempt_request_id',1000,'cash','DECLINED','Changed failure reason'
),'failed payment request ID cannot be reused with changed details','IDEMPOTENCY_KEY_REUSED');
SELECT gen_random_uuid() AS payment_request_id \gset
SELECT operations_action_idempotent(:'payment_request_id','payment',:'order_id',
 jsonb_build_object('invoiceId',:'invoice_id','amountCents',24000,'method','cash','reference','RCPT-OFFLINE-1','requestId',:'payment_request_id')) AS payment_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'payment_request_id','payment',:'order_id',
 jsonb_build_object('invoiceId',:'invoice_id','amountCents',24000,'method','cash','reference','RCPT-OFFLINE-1','requestId',:'payment_request_id'))=:'payment_result'::jsonb
 AND (SELECT count(*)=1 FROM payment_records WHERE invoice_id=:'invoice_id' AND kind='payment' AND request_id=:'payment_request_id'),
 'payment retry returns the original result without duplicating the payment'
);
SELECT gen_random_uuid() AS refund_request_id \gset
SELECT operations_action_idempotent(:'refund_request_id','refund',:'order_id',
 jsonb_build_object('invoiceId',:'invoice_id','amountCents',24000,'method','cash','reference','REFUND-OFFLINE-1','requestId',:'refund_request_id')) AS refund_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'refund_request_id','refund',:'order_id',
 jsonb_build_object('invoiceId',:'invoice_id','amountCents',24000,'method','cash','reference','REFUND-OFFLINE-1','requestId',:'refund_request_id'))=:'refund_result'::jsonb
 AND (SELECT count(*)=1 FROM payment_records WHERE invoice_id=:'invoice_id' AND kind='refund' AND request_id=:'refund_request_id'),
 'refund retry returns the original result without duplicating the refund'
);
SELECT gen_random_uuid() AS void_request_id \gset
SELECT operations_action_idempotent(:'void_request_id','invoice_void',:'order_id',
 jsonb_build_object('invoiceId',:'invoice_id')) AS void_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'void_request_id','invoice_void',:'order_id',
 jsonb_build_object('invoiceId',:'invoice_id'))=:'void_result'::jsonb
 AND (SELECT state='void' FROM invoices WHERE id=:'invoice_id'),
 'invoice void retry returns the original result without repeating the mutation'
);
SELECT gen_random_uuid() AS large_invoice_request_id \gset
SELECT jsonb_build_object(
 'number','INV-LARGE-OFFLINE',
 'lines',(SELECT jsonb_agg(jsonb_build_object('description',repeat('Brake repair ',15),'quantity',1,'unitCents',0) ORDER BY n) FROM generate_series(1,100) n),
 'taxCents',0,
 'note','Large offline repair invoice'
) AS large_invoice_data \gset
SELECT operations_action_idempotent(:'large_invoice_request_id','invoice',:'order_id',:'large_invoice_data'::jsonb) AS large_invoice_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'large_invoice_request_id','invoice',:'order_id',:'large_invoice_data'::jsonb)=:'large_invoice_result'::jsonb
 AND (SELECT jsonb_array_length(lines)=100 FROM invoices WHERE repair_order_id=:'order_id' AND number='INV-LARGE-OFFLINE'),
 '100-line invoice sync accepts its supported payload size and retries without duplication'
);
SELECT id AS part_id FROM part_requests WHERE repair_order_id=:'order_id' AND sku='OFFLINE-PAD-1' \gset
SELECT operations_action('part_update',:'order_id',jsonb_build_object('id',:'part_id','state','ordered','vendorId',:'vendor_id','unitCostCents',1250));
SELECT gen_random_uuid() AS receipt_request_id \gset
SELECT operations_action_idempotent(:'receipt_request_id','part_update',:'order_id',jsonb_build_object('id',:'part_id','state','received')) AS receipt_result \gset
SELECT pg_temp.assert_true(
 operations_action_idempotent(:'receipt_request_id','part_update',:'order_id',jsonb_build_object('id',:'part_id','state','received'))=:'receipt_result'::jsonb
 AND (SELECT state='received' FROM part_requests WHERE id=:'part_id')
 AND (SELECT count(*)=1 AND sum(quantity)=2 FROM stock_movements WHERE sku='OFFLINE-PAD-1'),
 'received part retry does not duplicate its inventory movement'
);
RESET ROLE;
SELECT id AS entry_id,stopped_at AS stopped FROM labor_entries
 WHERE repair_order_id=:'order_id' AND user_id='92000000-0000-4000-8000-000000000010' \gset
SELECT pg_temp.assert_true(
 (SELECT count(*)=1 AND bool_and(stopped_at=:'stopped'::timestamptz) FROM labor_entries WHERE repair_order_id=:'order_id' AND user_id='92000000-0000-4000-8000-000000000010'),
 'retry does not change the stopped clock'
);
INSERT INTO auth.users(id,email,raw_user_meta_data)
 VALUES('92000001-0000-4000-8000-000000000011','offline-work-other@example.invalid','{"shop_name":"Other offline work"}');
SET request.jwt.claim.sub='92000001-0000-4000-8000-000000000011';
SET ROLE authenticated;
SELECT quick_add_order('{"customer":{"firstName":"Other","lastName":"Shop","phoneMobile":"+14155552672"},"vehicle":{"year":2022,"make":"Honda","model":"Civic"}}') AS other_order_id \gset
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 gen_random_uuid(),'clock_stop',:'order_id','{"note":"Cross shop"}'
),'cross-shop user cannot stop another shop clock','NOT_FOUND');
SELECT pg_temp.reject(format(
 'SELECT operations_action_idempotent(%L,%L,%L,%L::jsonb)',
 gen_random_uuid(),'invoice',:'order_id','{"number":"FOREIGN-1","lines":[{"description":"Brake repair","quantity":1,"unitCents":1000}],"note":"Foreign order"}'
),'cross-shop user cannot issue an invoice for another shop order','NOT_FOUND');
RESET ROLE;
SELECT pg_temp.assert_true(
 (SELECT stopped_at=:'stopped'::timestamptz FROM labor_entries WHERE id=:'entry_id'),
 'cross-shop repair request leaves labor unchanged'
);
ROLLBACK;

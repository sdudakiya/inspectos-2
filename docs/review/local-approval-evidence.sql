-- Review-only harness. Run ONLY against a disposable database containing all
-- checked-in migrations and synthetic Supabase auth/storage schemas.
-- Uses two synthetic users; all fixtures and mutations are rolled back.
-- These are observations of current behavior, not desired acceptance tests.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
 ('10000000-0000-4000-8000-000000000001', 'review-a@example.invalid', '{"shop_name":"Review Shop A"}'),
 ('20000000-0000-4000-8000-000000000002', 'review-b@example.invalid', '{"shop_name":"Review Shop B"}');
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.current_shop_id() AS shop_id \gset a_
SELECT public.quick_add_order('{"customer":{"firstName":"Review","lastName":"Customer","phoneMobile":"+14155552671"},"vehicle":{"year":2021,"make":"Toyota","model":"Camry"}}') AS order_id \gset a_
SELECT public.dvi_start(:'a_order_id', NULL) AS dvi_id \gset a_
INSERT INTO public.dvi_items(shop_id,dvi_id,category,title,condition,estimated_cost)
VALUES (:'a_shop_id',:'a_dvi_id','Brakes','Front brakes','red',100) RETURNING id AS item_id \gset a_
INSERT INTO public.dvi_items(shop_id,dvi_id,category,title,condition,estimated_cost)
VALUES (:'a_shop_id',:'a_dvi_id','Tires','Rear tire','yellow',50);
INSERT INTO public.dvi_media(shop_id,dvi_item_id,storage_key,content_type,byte_size)
VALUES (:'a_shop_id',:'a_item_id',:'a_shop_id' || '/dvi/review-photo.jpg','image/jpeg',100);
INSERT INTO storage.objects(bucket_id,name) VALUES('dvi-media', :'a_shop_id' || '/dvi/review-photo.jpg');
SELECT public.dvi_send(:'a_dvi_id')->>'token' AS token \gset a_
RESET ROLE;

-- Positive control: ordinary read isolation across two shops.
SET request.jwt.claim.sub = '20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT 'cross_shop_order_rows_visible' AS observation, count(*) AS result
FROM public.repair_orders WHERE id = :'a_order_id';
RESET ROLE;
SET ROLE anon;
SELECT 'anon_can_read_inspection_using_valid_token' AS observation,
 public.portal_get(:'a_token') IS NOT NULL AS result;
SELECT 'customer_photo_count_with_one_stored_photo' AS observation,
 jsonb_array_length(public.portal_get(:'a_token')->'items'->0->'media') AS result;
RESET ROLE;
SET ROLE anon;
SELECT 'invalid_token_returns_no_inspection' AS observation,
 public.portal_get('not-a-real-token') IS NULL AS result;
SELECT 'rate_limit_allows_first_five' AS observation,
 bool_and(public.consume_api_rate_limit('portal_authorize','review-subject',3600,5)) AS result
 FROM generate_series(1,5);
SELECT 'rate_limit_denies_sixth' AS observation,
 public.consume_api_rate_limit('portal_authorize','review-subject',3600,5) AS result;
SELECT 'public_caller_changes_rate_window' AS observation,
 public.consume_api_rate_limit('portal_authorize','review-subject',1,10000) AS result;
SELECT 'normal_limit_allows_again_after_public_window_change' AS observation,
 public.consume_api_rate_limit('portal_authorize','review-subject',3600,5) AS result;
RESET ROLE;

SAVEPOINT empty_approval;
SET ROLE anon;
SELECT 'empty_decisions_and_blank_signature_accepted' AS observation,
 public.portal_authorize_public(:'a_token','[]','','','','') AS result;
RESET ROLE;
SELECT 'order_marked_approved_after_empty_decisions' AS observation, dvi_status AS result
FROM public.repair_orders WHERE id = :'a_order_id';
ROLLBACK TO SAVEPOINT empty_approval;

SAVEPOINT duplicate_approval;
SET ROLE anon;
SELECT 'duplicate_item_accepted_and_total_double_counted' AS observation,
 public.portal_authorize_public(:'a_token',
   jsonb_build_array(jsonb_build_object('itemId',:'a_item_id','approved',true),
                    jsonb_build_object('itemId',:'a_item_id','approved',true)),
   '', '', '', '') AS result;
RESET ROLE;
ROLLBACK TO SAVEPOINT duplicate_approval;

SAVEPOINT partial_approval;
SET ROLE anon;
SELECT 'one_of_two_recommended_items_accepted' AS observation,
 public.portal_authorize_public(:'a_token',
   jsonb_build_array(jsonb_build_object('itemId',:'a_item_id','approved',true)),
   '', '', '', '') AS result;
RESET ROLE;
ROLLBACK TO SAVEPOINT partial_approval;

-- The staff UI locks media after authorization; verify enforcement beneath it.
SAVEPOINT media_lock;
SET ROLE anon;
SELECT public.portal_authorize_public(:'a_token',
 (SELECT jsonb_build_array(jsonb_build_object('itemId',:'a_item_id','approved',true))),
 '', '', '', '');
RESET ROLE;
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
WITH deleted AS (DELETE FROM public.dvi_media WHERE dvi_item_id = :'a_item_id' RETURNING id)
SELECT 'authorized_inspection_media_metadata_deleted_by_staff' AS observation, count(*) AS result FROM deleted;
WITH deleted AS (DELETE FROM storage.objects WHERE name = :'a_shop_id' || '/dvi/review-photo.jpg' RETURNING name)
SELECT 'authorized_inspection_storage_object_deleted_by_staff' AS observation, count(*) AS result FROM deleted;
RESET ROLE;
ROLLBACK TO SAVEPOINT media_lock;

-- The application sends a token, but there is no snapshot of the quoted values.
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
WITH changed AS (UPDATE public.dvi_items SET estimated_cost = 999
 WHERE id = :'a_item_id' RETURNING estimated_cost)
SELECT 'sent_unapproved_quote_price_changed_by_staff' AS observation, estimated_cost AS result FROM changed;
RESET ROLE;
SET ROLE anon;
SELECT 'existing_customer_link_shows_changed_quote' AS observation,
 public.portal_get(:'a_token')->'items'->0->'estimatedCostCents' AS result;
RESET ROLE;
ROLLBACK;

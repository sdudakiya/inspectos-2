CREATE TABLE public.service_documents (
  id uuid PRIMARY KEY, shop_id uuid NOT NULL REFERENCES public.shops(id),
  repair_order_id uuid NOT NULL REFERENCES public.repair_orders(id),
  title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 150),
  purpose text NOT NULL CHECK(purpose IN ('inspection','estimate','invoice','completion','other')),
  version integer NOT NULL, storage_key text NOT NULL UNIQUE,
  content_type text NOT NULL CHECK(content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
  byte_size integer NOT NULL CHECK(byte_size > 0 AND byte_size <= 10485760),
  content_hash text NOT NULL, author_id uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  UNIQUE(repair_order_id,title,version)
);
CREATE INDEX idx_service_documents_order ON public.service_documents(repair_order_id,created_at);
ALTER TABLE public.service_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_documents FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.service_documents TO authenticated;
CREATE POLICY documents_read ON public.service_documents FOR SELECT TO authenticated USING(shop_id=current_shop_id());
GRANT SELECT, INSERT ON public.service_documents TO service_role;

CREATE OR REPLACE FUNCTION public.register_service_document(p_id uuid,p_shop uuid,p_order uuid,p_author uuid,p_title text,p_purpose text,p_key text,p_type text,p_size integer,p_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_version integer; d service_documents%ROWTYPE;
BEGIN
  PERFORM 1 FROM repair_orders WHERE id=p_order AND shop_id=p_shop FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=p_author AND shop_id=p_shop AND is_active) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT * INTO d FROM service_documents WHERE id=p_id;
  IF FOUND THEN
    IF (d.shop_id,d.repair_order_id,d.content_hash,d.title,d.purpose) IS DISTINCT FROM (p_shop,p_order,p_hash,p_title,p_purpose) THEN RAISE EXCEPTION 'VALIDATION_FAILED'; END IF;
    RETURN d.id;
  END IF;
  IF split_part(p_key,'/',1) <> p_shop::text OR split_part(p_key,'/',2) <> p_order::text THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT coalesce(max(version),0)+1 INTO v_version FROM service_documents WHERE repair_order_id=p_order AND title=p_title;
  INSERT INTO service_documents(id,shop_id,repair_order_id,title,purpose,version,storage_key,content_type,byte_size,content_hash,author_id)
    VALUES(p_id,p_shop,p_order,p_title,p_purpose,v_version,p_key,p_type,p_size,p_hash,p_author);
  INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
    VALUES(p_shop,p_order,p_author,'DOCUMENT_SHARED',jsonb_build_object('documentId',p_id,'title',p_title,'version',v_version));
  RETURN p_id;
END $$;
REVOKE ALL ON FUNCTION public.register_service_document(uuid,uuid,uuid,uuid,text,text,text,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.register_service_document(uuid,uuid,uuid,uuid,text,text,text,text,integer,text) TO service_role;
CREATE OR REPLACE FUNCTION public.revoke_service_document(p_document uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_shop uuid := require_permission('dvi.edit'); d service_documents%ROWTYPE;
BEGIN
  UPDATE service_documents SET revoked_at=now() WHERE id=p_document AND shop_id=v_shop AND revoked_at IS NULL RETURNING * INTO d;
  IF FOUND THEN INSERT INTO audit_events(shop_id,repair_order_id,user_id,event_type,payload)
    VALUES(v_shop,d.repair_order_id,auth.uid(),'DOCUMENT_REVOKED',jsonb_build_object('documentId',d.id)); END IF;
END $$;
REVOKE ALL ON FUNCTION public.revoke_service_document(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.revoke_service_document(uuid) TO authenticated;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('service-documents','service-documents',false,10485760,ARRAY['application/pdf','image/jpeg','image/png','image/webp'])
ON CONFLICT(id) DO UPDATE SET public=false,file_size_limit=10485760,allowed_mime_types=EXCLUDED.allowed_mime_types;
CREATE POLICY "documents staff read" ON storage.objects FOR SELECT TO authenticated
USING(bucket_id='service-documents' AND (storage.foldername(name))[1]=current_shop_id()::text);
-- Uploads use a validated, authenticated server endpoint; no browser write policy.
CREATE OR REPLACE FUNCTION public.guard_service_document_object()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF OLD.bucket_id='service-documents' AND EXISTS(SELECT 1 FROM service_documents WHERE storage_key=OLD.name) THEN
    RAISE EXCEPTION 'DOCUMENT_IMMUTABLE' USING DETAIL='Shared documents are retained as evidence. Revoke customer access or publish a new version.';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_service_document_object() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER protect_service_document BEFORE UPDATE OR DELETE ON storage.objects FOR EACH ROW EXECUTE FUNCTION public.guard_service_document_object();

-- Service-only metadata, scoped by the same token as the customer page.
CREATE OR REPLACE FUNCTION public.portal_documents(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'purpose',purpose,'version',version,'createdAt',created_at,
  'storageKey',storage_key,'contentType',content_type,'byteSize',byte_size) ORDER BY created_at DESC),'[]'::jsonb)
  FROM service_documents WHERE repair_order_id=portal_order(p_token) AND revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION public.portal_documents(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_documents(text) TO service_role;

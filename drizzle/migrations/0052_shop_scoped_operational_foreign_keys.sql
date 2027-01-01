-- Extend same-shop referential integrity to operational records. Keep user
-- references separate because profile deletion and cross-shop staff semantics
-- need their own policy. PostgreSQL 15+ column lists preserve shop_id when an
-- optional relationship uses ON DELETE SET NULL.
BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS uq_bays_id_shop
  ON public.bays (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_repair_orders_id_shop
  ON public.repair_orders (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dvi_templates_id_shop
  ON public.dvi_templates (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dvi_inspections_id_shop
  ON public.dvi_inspections (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dvi_items_id_shop
  ON public.dvi_items (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_parts_vendors_id_shop
  ON public.parts_vendors (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_id_shop
  ON public.invoices (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_part_requests_id_shop
  ON public.part_requests (id, shop_id);

ALTER TABLE public.appointments
  DROP CONSTRAINT appointments_bay_id_fkey,
  DROP CONSTRAINT appointments_customer_id_fkey,
  DROP CONSTRAINT appointments_repair_order_id_fkey,
  DROP CONSTRAINT appointments_vehicle_id_fkey;
ALTER TABLE public.audit_events DROP CONSTRAINT audit_events_repair_order_id_fkey;
ALTER TABLE public.dvi_inspections
  DROP CONSTRAINT dvi_inspections_repair_order_id_fkey,
  DROP CONSTRAINT dvi_inspections_template_id_fkey;
ALTER TABLE public.dvi_items DROP CONSTRAINT dvi_items_dvi_id_fkey;
ALTER TABLE public.dvi_media DROP CONSTRAINT dvi_media_dvi_item_id_fkey;
ALTER TABLE public.followups DROP CONSTRAINT followups_repair_order_id_fkey;
ALTER TABLE public.invoices DROP CONSTRAINT invoices_repair_order_id_fkey;
ALTER TABLE public.labor_entries DROP CONSTRAINT labor_entries_repair_order_id_fkey;
ALTER TABLE public.messages
  DROP CONSTRAINT messages_customer_id_fkey,
  DROP CONSTRAINT messages_repair_order_id_fkey;
ALTER TABLE public.part_requests
  DROP CONSTRAINT part_requests_repair_order_id_fkey,
  DROP CONSTRAINT part_requests_vendor_id_fkey;
ALTER TABLE public.payment_attempts DROP CONSTRAINT payment_attempts_invoice_id_fkey;
ALTER TABLE public.payment_records DROP CONSTRAINT payment_records_invoice_id_fkey;
ALTER TABLE public.repair_orders
  DROP CONSTRAINT repair_orders_bay_id_fkey,
  DROP CONSTRAINT repair_orders_parts_vendor_id_fkey;
ALTER TABLE public.service_conversations
  DROP CONSTRAINT service_conversations_repair_order_id_fkey;
ALTER TABLE public.service_documents
  DROP CONSTRAINT service_documents_repair_order_id_fkey;
ALTER TABLE public.service_links DROP CONSTRAINT service_links_repair_order_id_fkey;
ALTER TABLE public.service_updates DROP CONSTRAINT service_updates_repair_order_id_fkey;
ALTER TABLE public.stock_movements DROP CONSTRAINT stock_movements_part_request_id_fkey;
ALTER TABLE public.work_tasks
  DROP CONSTRAINT work_tasks_dvi_item_id_fkey,
  DROP CONSTRAINT work_tasks_repair_order_id_fkey;

ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_shop_bay_fkey FOREIGN KEY (bay_id, shop_id)
    REFERENCES public.bays (id, shop_id) NOT VALID,
  ADD CONSTRAINT appointments_shop_customer_fkey FOREIGN KEY (customer_id, shop_id)
    REFERENCES public.customers (id, shop_id) NOT VALID,
  ADD CONSTRAINT appointments_shop_repair_order_fkey FOREIGN KEY (repair_order_id, shop_id)
    REFERENCES public.repair_orders (id, shop_id) NOT VALID,
  ADD CONSTRAINT appointments_shop_vehicle_fkey FOREIGN KEY (vehicle_id, shop_id)
    REFERENCES public.vehicles (id, shop_id) NOT VALID;
ALTER TABLE public.audit_events
  ADD CONSTRAINT audit_events_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  ON DELETE SET NULL (repair_order_id) NOT VALID;
ALTER TABLE public.dvi_inspections
  ADD CONSTRAINT dvi_inspections_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT dvi_inspections_shop_template_fkey
  FOREIGN KEY (template_id, shop_id) REFERENCES public.dvi_templates (id, shop_id)
  NOT VALID;
ALTER TABLE public.dvi_items
  ADD CONSTRAINT dvi_items_shop_inspection_fkey
  FOREIGN KEY (dvi_id, shop_id) REFERENCES public.dvi_inspections (id, shop_id)
  ON DELETE CASCADE NOT VALID;
ALTER TABLE public.dvi_media
  ADD CONSTRAINT dvi_media_shop_item_fkey
  FOREIGN KEY (dvi_item_id, shop_id) REFERENCES public.dvi_items (id, shop_id)
  ON DELETE CASCADE NOT VALID;
ALTER TABLE public.followups
  ADD CONSTRAINT followups_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;
ALTER TABLE public.labor_entries
  ADD CONSTRAINT labor_entries_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_shop_customer_fkey
  FOREIGN KEY (customer_id, shop_id) REFERENCES public.customers (id, shop_id)
  ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT messages_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  ON DELETE SET NULL (repair_order_id) NOT VALID;
ALTER TABLE public.part_requests
  ADD CONSTRAINT part_requests_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID,
  ADD CONSTRAINT part_requests_shop_vendor_fkey
  FOREIGN KEY (vendor_id, shop_id) REFERENCES public.parts_vendors (id, shop_id)
  NOT VALID;
ALTER TABLE public.payment_attempts
  ADD CONSTRAINT payment_attempts_shop_invoice_fkey
  FOREIGN KEY (invoice_id, shop_id) REFERENCES public.invoices (id, shop_id)
  NOT VALID;
ALTER TABLE public.payment_records
  ADD CONSTRAINT payment_records_shop_invoice_fkey
  FOREIGN KEY (invoice_id, shop_id) REFERENCES public.invoices (id, shop_id)
  NOT VALID;
ALTER TABLE public.repair_orders
  ADD CONSTRAINT repair_orders_shop_bay_fkey
  FOREIGN KEY (bay_id, shop_id) REFERENCES public.bays (id, shop_id)
  ON DELETE SET NULL (bay_id) NOT VALID,
  ADD CONSTRAINT repair_orders_shop_parts_vendor_fkey
  FOREIGN KEY (parts_vendor_id, shop_id) REFERENCES public.parts_vendors (id, shop_id)
  ON DELETE SET NULL (parts_vendor_id) NOT VALID;
ALTER TABLE public.service_conversations
  ADD CONSTRAINT service_conversations_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;
ALTER TABLE public.service_documents
  ADD CONSTRAINT service_documents_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;
ALTER TABLE public.service_links
  ADD CONSTRAINT service_links_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;
ALTER TABLE public.service_updates
  ADD CONSTRAINT service_updates_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;
ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_movements_shop_part_request_fkey
  FOREIGN KEY (part_request_id, shop_id) REFERENCES public.part_requests (id, shop_id)
  NOT VALID;
ALTER TABLE public.work_tasks
  ADD CONSTRAINT work_tasks_shop_dvi_item_fkey
  FOREIGN KEY (dvi_item_id, shop_id) REFERENCES public.dvi_items (id, shop_id)
  NOT VALID,
  ADD CONSTRAINT work_tasks_shop_repair_order_fkey
  FOREIGN KEY (repair_order_id, shop_id) REFERENCES public.repair_orders (id, shop_id)
  NOT VALID;

ALTER TABLE public.appointments VALIDATE CONSTRAINT appointments_shop_bay_fkey;
ALTER TABLE public.appointments VALIDATE CONSTRAINT appointments_shop_customer_fkey;
ALTER TABLE public.appointments VALIDATE CONSTRAINT appointments_shop_repair_order_fkey;
ALTER TABLE public.appointments VALIDATE CONSTRAINT appointments_shop_vehicle_fkey;
ALTER TABLE public.audit_events VALIDATE CONSTRAINT audit_events_shop_repair_order_fkey;
ALTER TABLE public.dvi_inspections VALIDATE CONSTRAINT dvi_inspections_shop_repair_order_fkey;
ALTER TABLE public.dvi_inspections VALIDATE CONSTRAINT dvi_inspections_shop_template_fkey;
ALTER TABLE public.dvi_items VALIDATE CONSTRAINT dvi_items_shop_inspection_fkey;
ALTER TABLE public.dvi_media VALIDATE CONSTRAINT dvi_media_shop_item_fkey;
ALTER TABLE public.followups VALIDATE CONSTRAINT followups_shop_repair_order_fkey;
ALTER TABLE public.invoices VALIDATE CONSTRAINT invoices_shop_repair_order_fkey;
ALTER TABLE public.labor_entries VALIDATE CONSTRAINT labor_entries_shop_repair_order_fkey;
ALTER TABLE public.messages VALIDATE CONSTRAINT messages_shop_customer_fkey;
ALTER TABLE public.messages VALIDATE CONSTRAINT messages_shop_repair_order_fkey;
ALTER TABLE public.part_requests VALIDATE CONSTRAINT part_requests_shop_repair_order_fkey;
ALTER TABLE public.part_requests VALIDATE CONSTRAINT part_requests_shop_vendor_fkey;
ALTER TABLE public.payment_attempts VALIDATE CONSTRAINT payment_attempts_shop_invoice_fkey;
ALTER TABLE public.payment_records VALIDATE CONSTRAINT payment_records_shop_invoice_fkey;
ALTER TABLE public.repair_orders VALIDATE CONSTRAINT repair_orders_shop_bay_fkey;
ALTER TABLE public.repair_orders VALIDATE CONSTRAINT repair_orders_shop_parts_vendor_fkey;
ALTER TABLE public.service_conversations VALIDATE CONSTRAINT service_conversations_shop_repair_order_fkey;
ALTER TABLE public.service_documents VALIDATE CONSTRAINT service_documents_shop_repair_order_fkey;
ALTER TABLE public.service_links VALIDATE CONSTRAINT service_links_shop_repair_order_fkey;
ALTER TABLE public.service_updates VALIDATE CONSTRAINT service_updates_shop_repair_order_fkey;
ALTER TABLE public.stock_movements VALIDATE CONSTRAINT stock_movements_shop_part_request_fkey;
ALTER TABLE public.work_tasks VALIDATE CONSTRAINT work_tasks_shop_dvi_item_fkey;
ALTER TABLE public.work_tasks VALIDATE CONSTRAINT work_tasks_shop_repair_order_fkey;
COMMIT;

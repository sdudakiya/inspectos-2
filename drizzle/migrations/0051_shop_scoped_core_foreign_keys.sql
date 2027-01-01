-- Preserve current delete behavior while requiring core parents to belong to
-- the same shop as their children. Existing single-column foreign keys stay
-- in place for compatibility with their original delete actions.
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_id_shop
  ON public.customers (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicles_id_shop
  ON public.vehicles (id, shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_status_pipelines_id_shop
  ON public.status_pipelines (id, shop_id);

ALTER TABLE public.vehicles
  ADD CONSTRAINT vehicles_shop_customer_fkey
  FOREIGN KEY (customer_id, shop_id)
  REFERENCES public.customers (id, shop_id)
  ON DELETE CASCADE NOT VALID;

ALTER TABLE public.repair_orders
  ADD CONSTRAINT repair_orders_shop_customer_fkey
  FOREIGN KEY (customer_id, shop_id)
  REFERENCES public.customers (id, shop_id)
  NOT VALID;

ALTER TABLE public.repair_orders
  ADD CONSTRAINT repair_orders_shop_vehicle_fkey
  FOREIGN KEY (vehicle_id, shop_id)
  REFERENCES public.vehicles (id, shop_id)
  NOT VALID;

ALTER TABLE public.repair_orders
  ADD CONSTRAINT repair_orders_shop_status_fkey
  FOREIGN KEY (current_status_id, shop_id)
  REFERENCES public.status_pipelines (id, shop_id)
  NOT VALID;

ALTER TABLE public.vehicles VALIDATE CONSTRAINT vehicles_shop_customer_fkey;
ALTER TABLE public.repair_orders VALIDATE CONSTRAINT repair_orders_shop_customer_fkey;
ALTER TABLE public.repair_orders VALIDATE CONSTRAINT repair_orders_shop_vehicle_fkey;
ALTER TABLE public.repair_orders VALIDATE CONSTRAINT repair_orders_shop_status_fkey;

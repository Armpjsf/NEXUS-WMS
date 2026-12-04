ALTER TABLE public.outbound_orders
  ADD COLUMN IF NOT EXISTS tms_dispatch_error TEXT;

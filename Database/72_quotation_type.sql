-- 72: tag quotations as 'normal' or 'series' (Series Quotation page now saves to the DB).
-- Same table + same numbering sequence as normal quotations; old rows stay 'normal'.
-- Existing readers (reports, enquiry tracker, dashboard, order sync) are limited to
-- 'normal' until a series-aware version is wanted; see the readers filtered in the code.
ALTER TABLE public.lto_make_quotations
  ADD COLUMN IF NOT EXISTS quotation_type text NOT NULL DEFAULT 'normal';
ALTER TABLE public.lto_make_quotations
  DROP CONSTRAINT IF EXISTS lto_make_quotations_quotation_type_check;
ALTER TABLE public.lto_make_quotations
  ADD CONSTRAINT lto_make_quotations_quotation_type_check
  CHECK (quotation_type IN ('normal', 'series'));

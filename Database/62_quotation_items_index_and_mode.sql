-- 62: index on lto_make_quotation_items + quotation mode (comparison / finalization)
-- lto_make_quotation_items (73k+ rows) had no index on quotation_id / quotation_no,
-- so every quotation load / delete cascade scanned the whole table.
CREATE INDEX IF NOT EXISTS idx_make_quotation_items_quotation_id
  ON public.lto_make_quotation_items (quotation_id);
CREATE INDEX IF NOT EXISTS idx_make_quotation_items_quotation_no
  ON public.lto_make_quotation_items (quotation_no);

-- 'comparison' = both series shown for every item (default, original quotation).
-- 'finalization' = revision keeping only the items/series the client finalised.
ALTER TABLE public.lto_make_quotations
  ADD COLUMN IF NOT EXISTS quotation_mode text NOT NULL DEFAULT 'comparison';
ALTER TABLE public.lto_make_quotations
  DROP CONSTRAINT IF EXISTS lto_make_quotations_quotation_mode_check;
ALTER TABLE public.lto_make_quotations
  ADD CONSTRAINT lto_make_quotations_quotation_mode_check
  CHECK (quotation_mode IN ('comparison', 'finalization'));

-- =====================================================================
-- 49_quotation_items_series_group.sql   (Item refactor -- Batch 3)
--
-- Series Quotation now saves BOTH series of an item (one row for the Lite
-- item, one for the UT item, each with its own item_name / item_code).
-- series_group links the two rows of the same quotation item so a revision
-- can put them back on one row. NULL for Normal Quotation rows, Freight /
-- Packaging rows and every row saved before this change.
-- Additive only.
-- =====================================================================

ALTER TABLE public.lto_make_quotation_items
  ADD COLUMN IF NOT EXISTS series_group integer;

COMMENT ON COLUMN public.lto_make_quotation_items.series_group IS
  'Series Quotation: item index; the lite_series and ut_series rows of one item share it.';

-- =====================================================================
-- 52_item_category_dropdown.sql   (Item refactor -- Batch 5)
--
-- Category dropdown on Master > Items > item page reads lto_dropdown
-- (category = 'item_category'), seeded here with the distinct categories
-- already used by common items. The short-lived view
-- lto_item_category_options (first version of this file) is dropped.
-- =====================================================================

BEGIN;

INSERT INTO public.lto_dropdown (category, value)
SELECT DISTINCT 'item_category', btrim(item_category)
  FROM public.lto_item_commons
 WHERE nullif(btrim(item_category), '') IS NOT NULL
ON CONFLICT (category, value) DO NOTHING;

DROP VIEW IF EXISTS public.lto_item_category_options;

COMMIT;

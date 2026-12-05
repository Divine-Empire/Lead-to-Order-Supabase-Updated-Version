-- =====================================================================
-- 51_item_import_rpc.sql   (Item refactor -- Batch 5: CSV import)
--
-- lto_import_items(p_rows, p_updated_by): Master > Items CSV import, one
-- call per chunk of changed rows (the browser works out what changed and
-- checks conflicts first; see src/utils/itemSpecsCsv.js). Each row:
--   { uuid, item_name, unit, type, rate, reseller_rate, technical_specs,
--     remarks, video,                       -- item fields (written as given)
--     common_name,                          -- link to this common (created if new)
--     item_category, set_category,          -- common's category (when set_category)
--     gst_percent }                         -- common's GST % (when not null)
-- Images are never touched. All rows of a call succeed or fail together.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.lto_import_items(p_rows jsonb, p_updated_by text)
RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE v_count integer;
BEGIN
  CREATE TEMP TABLE _imp ON COMMIT DROP AS
  SELECT * FROM jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) AS x(
    uuid uuid, item_name text, unit text, type text, rate numeric, reseller_rate numeric,
    technical_specs text, remarks text, video text, common_name text,
    item_category text, set_category boolean, gst_percent numeric);

  IF EXISTS (SELECT 1 FROM _imp WHERE type NOT IN ('basic', 'lite_series', 'ut_series')) THEN
    RAISE EXCEPTION 'INVALID_TYPE';
  END IF;

  -- commons that do not exist yet
  INSERT INTO public.lto_item_commons (common_item_name, updated_by)
  SELECT DISTINCT ON (upper(btrim(common_name))) btrim(common_name), p_updated_by
    FROM _imp
   WHERE nullif(btrim(common_name), '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.lto_item_commons c WHERE upper(btrim(c.common_item_name)) = upper(btrim(_imp.common_name)))
  ON CONFLICT DO NOTHING;

  UPDATE public.lto_items i
     SET item_name       = btrim(r.item_name),
         unit            = nullif(btrim(r.unit), ''),
         type            = r.type,
         rate            = r.rate,
         reseller_rate   = r.reseller_rate,
         technical_specs = nullif(btrim(r.technical_specs), ''),
         remarks         = nullif(btrim(r.remarks), ''),
         video           = nullif(btrim(r.video), ''),
         common_uuid     = coalesce(c.uuid, i.common_uuid),
         updated_at      = now(),
         updated_by      = p_updated_by
    FROM _imp r
    LEFT JOIN public.lto_item_commons c ON upper(btrim(c.common_item_name)) = upper(btrim(r.common_name))
   WHERE i.uuid = r.uuid;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- common fields (the browser makes sure rows of one common agree)
  UPDATE public.lto_item_commons c
     SET item_category = CASE WHEN x.set_category THEN nullif(btrim(x.item_category), '') ELSE c.item_category END,
         gst_percent   = coalesce(x.gst_percent, c.gst_percent),
         updated_at    = now(),
         updated_by    = p_updated_by
    FROM (
      SELECT DISTINCT ON (i.common_uuid) i.common_uuid, r.item_category, coalesce(r.set_category, false) AS set_category, r.gst_percent
        FROM _imp r JOIN public.lto_items i ON i.uuid = r.uuid
       WHERE coalesce(r.set_category, false) OR r.gst_percent IS NOT NULL
       ORDER BY i.common_uuid, r.set_category DESC
    ) x
   WHERE c.uuid = x.common_uuid;

  -- a category first seen in an import joins the Category dropdown
  -- (lto_dropdown 'item_category', see 52_item_category_dropdown.sql)
  INSERT INTO public.lto_dropdown (category, value)
  SELECT DISTINCT 'item_category', btrim(item_category)
    FROM _imp
   WHERE coalesce(set_category, false) AND nullif(btrim(item_category), '') IS NOT NULL
  ON CONFLICT (category, value) DO NOTHING;

  RETURN v_count;
END $$;

GRANT EXECUTE ON FUNCTION public.lto_import_items(jsonb, text) TO anon, authenticated;

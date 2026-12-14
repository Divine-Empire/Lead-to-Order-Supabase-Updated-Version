-- 71: Items Master export/import carries HSN Code and Purchaser (common-level, like Category / GST %).
-- lto_import_items gets hsn_code/set_hsn and purchaser/set_purchaser; set_* = the column was in the file
-- (blank then clears the value). Old rows without these keys behave as before.
CREATE OR REPLACE FUNCTION public.lto_import_items(p_rows jsonb, p_updated_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE v_count integer;
BEGIN
  CREATE TEMP TABLE _imp ON COMMIT DROP AS
  SELECT * FROM jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) AS x(
    uuid uuid, item_name text, unit text, type text, rate numeric, reseller_rate numeric,
    technical_specs text, remarks text, video text, common_name text,
    item_category text, set_category boolean, gst_percent numeric,
    hsn_code text, set_hsn boolean, purchaser text, set_purchaser boolean);

  IF EXISTS (SELECT 1 FROM _imp WHERE type NOT IN ('basic', 'lite_series', 'ut_series')) THEN
    RAISE EXCEPTION 'INVALID_TYPE';
  END IF;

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
     SET item_category = CASE WHEN x.set_category  THEN nullif(btrim(x.item_category), '') ELSE c.item_category END,
         hsn_code      = CASE WHEN x.set_hsn       THEN nullif(btrim(x.hsn_code), '')      ELSE c.hsn_code END,
         purchaser     = CASE WHEN x.set_purchaser THEN nullif(btrim(x.purchaser), '')     ELSE c.purchaser END,
         gst_percent   = coalesce(x.gst_percent, c.gst_percent),
         updated_at    = now(),
         updated_by    = p_updated_by
    FROM (
      SELECT i.common_uuid,
             (array_agg(r.item_category ORDER BY r.set_category DESC NULLS LAST))[1] AS item_category,
             bool_or(coalesce(r.set_category, false))  AS set_category,
             (array_agg(r.hsn_code ORDER BY r.set_hsn DESC NULLS LAST))[1] AS hsn_code,
             bool_or(coalesce(r.set_hsn, false))       AS set_hsn,
             (array_agg(r.purchaser ORDER BY r.set_purchaser DESC NULLS LAST))[1] AS purchaser,
             bool_or(coalesce(r.set_purchaser, false)) AS set_purchaser,
             max(r.gst_percent) AS gst_percent
        FROM _imp r JOIN public.lto_items i ON i.uuid = r.uuid
       WHERE coalesce(r.set_category, false) OR coalesce(r.set_hsn, false) OR coalesce(r.set_purchaser, false) OR r.gst_percent IS NOT NULL
       GROUP BY i.common_uuid
    ) x
   WHERE c.uuid = x.common_uuid;

  INSERT INTO public.lto_dropdown (category, value)
  SELECT DISTINCT 'item_category', btrim(item_category)
    FROM _imp
   WHERE coalesce(set_category, false) AND nullif(btrim(item_category), '') IS NOT NULL
  ON CONFLICT (category, value) DO NOTHING;

  RETURN v_count;
END $function$;

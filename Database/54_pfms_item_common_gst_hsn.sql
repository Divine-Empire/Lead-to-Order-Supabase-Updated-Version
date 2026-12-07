-- Widens lto_set_item_common_fields (53_item_refactor_batch6.sql) so PFMS's Master > Items
-- Add/Edit modals can also set the common's name, GST% and HSN code, not just
-- category/purchaser. New params are optional (DEFAULT NULL = leave unchanged) so any
-- existing 4-arg caller keeps working unmodified.
--
-- common_item_name has a case-insensitive UNIQUE constraint (48_item_refactor_batch1.sql),
-- so a caller-supplied name that collides with a DIFFERENT common is rejected with
-- 'DUPLICATE_COMMON_NAME:<existing name>' (same convention as lto_update_item_basic's
-- 'DUPLICATE_CODE:<existing name>') rather than silently merging the two commons.

DROP FUNCTION IF EXISTS public.lto_set_item_common_fields(uuid, text, text, text);

CREATE FUNCTION public.lto_set_item_common_fields(
  p_item_uuid uuid,
  p_item_category text,
  p_purchaser text,
  p_updated_by text,
  p_common_item_name text DEFAULT NULL,
  p_gst_percent numeric DEFAULT NULL,
  p_hsn_code text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_common uuid;
  v_new_name text;
  v_conflict_name text;
BEGIN
  SELECT common_uuid INTO v_common FROM public.lto_items WHERE uuid = p_item_uuid;
  IF v_common IS NULL THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND';
  END IF;

  IF p_common_item_name IS NOT NULL THEN
    v_new_name := btrim(p_common_item_name);
    IF v_new_name = '' THEN
      RAISE EXCEPTION 'COMMON_NAME_REQUIRED';
    END IF;

    SELECT common_item_name INTO v_conflict_name
    FROM public.lto_item_commons
    WHERE upper(btrim(common_item_name)) = upper(v_new_name)
      AND uuid <> v_common
    LIMIT 1;

    IF v_conflict_name IS NOT NULL THEN
      RAISE EXCEPTION 'DUPLICATE_COMMON_NAME:%', v_conflict_name;
    END IF;
  END IF;

  UPDATE public.lto_item_commons
  SET item_category = p_item_category,
      purchaser = p_purchaser,
      common_item_name = COALESCE(v_new_name, common_item_name),
      gst_percent = COALESCE(p_gst_percent, gst_percent),
      hsn_code = COALESCE(NULLIF(btrim(p_hsn_code), ''), hsn_code),
      updated_at = now(),
      updated_by = p_updated_by
  WHERE uuid = v_common;
END;
$$;

GRANT EXECUTE ON FUNCTION public.lto_set_item_common_fields(uuid, text, text, text, text, numeric, text)
  TO anon, authenticated, service_role;

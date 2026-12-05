-- =====================================================================
-- 50_item_refactor_batch5.sql   (Item refactor -- Batch 5: Master Items)
--
-- Master > Items now edits the new model directly:
--   item fields   -> lto_items (name, unit, type, rate, reseller_rate,
--                    technical_specs, remarks, img, video)
--   common fields -> lto_item_commons (item_category, gst_percent, hsn_code),
--                    shared by every item of that common
--
-- Until the other apps move off lto_item_specs (Batch 6), two sync triggers
-- keep the old tables right:
--   * lto_items rate/spec change      -> upsert its 'basic' lto_item_specs row
--     (Service-Support / Service-Inbound still read rate + specs from there)
--   * lto_item_commons category change -> lto_items.item_category of its items
--     (Purchase-FMS / Engineer-Dashboard still read item_category there)
-- The reverse mirror from Batch 1 (specs basic -> lto_items) stays; both only
-- write when a value really differs, so they never loop.
-- Additive only. One transaction.
-- =====================================================================

BEGIN;

-- ---------- 1. save one item + its common (Item detail page) ----------
CREATE OR REPLACE FUNCTION public.lto_save_item_v2(
  p_item_uuid       uuid,
  p_item_name       text,
  p_unit            text,
  p_type            text,
  p_rate            numeric,
  p_reseller_rate   numeric,
  p_technical_specs text,
  p_remarks         text,
  p_img             text,
  p_video           text,
  p_item_category   text,
  p_gst_percent     numeric,
  p_hsn_code        text,
  p_updated_by      text
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_common uuid;
BEGIN
  IF p_type IS NOT NULL AND p_type NOT IN ('basic', 'lite_series', 'ut_series') THEN
    RAISE EXCEPTION 'INVALID_TYPE';
  END IF;

  UPDATE public.lto_items
     SET item_name       = btrim(p_item_name),
         unit            = NULLIF(btrim(p_unit), ''),
         type            = coalesce(p_type, type),
         rate            = p_rate,
         reseller_rate   = p_reseller_rate,
         technical_specs = NULLIF(btrim(p_technical_specs), ''),
         remarks         = NULLIF(btrim(p_remarks), ''),
         img             = NULLIF(btrim(p_img), ''),
         video           = NULLIF(btrim(p_video), ''),
         updated_at      = now(),
         updated_by      = p_updated_by
   WHERE uuid = p_item_uuid
   RETURNING common_uuid INTO v_common;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND';
  END IF;

  IF v_common IS NOT NULL THEN
    UPDATE public.lto_item_commons
       SET item_category = NULLIF(btrim(p_item_category), ''),
           gst_percent   = coalesce(p_gst_percent, 18),
           hsn_code      = NULLIF(btrim(p_hsn_code), ''),
           updated_at    = now(),
           updated_by    = p_updated_by
     WHERE uuid = v_common;
  END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.lto_save_item_v2(uuid, text, text, text, numeric, numeric, text, text, text, text, text, numeric, text, text)
  TO anon, authenticated;

-- ---------- 2. lto_items -> lto_item_specs basic row ----------
CREATE OR REPLACE FUNCTION public.lto_items_sync_basic_spec() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.lto_item_specs AS s
    (item_uuid, type, rate, reseller_rate, technical_specs, img, video, remarks, updated_at, updated_by)
  VALUES (NEW.uuid, 'basic', NEW.rate, NEW.reseller_rate, NEW.technical_specs, NEW.img, NEW.video, NEW.remarks, now(), NEW.updated_by)
  ON CONFLICT (item_uuid, type) DO UPDATE
     SET rate = EXCLUDED.rate, reseller_rate = EXCLUDED.reseller_rate, technical_specs = EXCLUDED.technical_specs,
         img = EXCLUDED.img, video = EXCLUDED.video, remarks = EXCLUDED.remarks,
         updated_at = now(), updated_by = EXCLUDED.updated_by
   WHERE (s.rate, s.reseller_rate, s.technical_specs, s.img, s.video, s.remarks)
         IS DISTINCT FROM (EXCLUDED.rate, EXCLUDED.reseller_rate, EXCLUDED.technical_specs, EXCLUDED.img, EXCLUDED.video, EXCLUDED.remarks);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lto_items_sync_basic_spec ON public.lto_items;
CREATE TRIGGER lto_items_sync_basic_spec AFTER UPDATE OF rate, reseller_rate, technical_specs, img, video, remarks ON public.lto_items
  FOR EACH ROW
  WHEN ((OLD.rate, OLD.reseller_rate, OLD.technical_specs, OLD.img, OLD.video, OLD.remarks)
        IS DISTINCT FROM (NEW.rate, NEW.reseller_rate, NEW.technical_specs, NEW.img, NEW.video, NEW.remarks))
  EXECUTE FUNCTION public.lto_items_sync_basic_spec();

-- ---------- 3. lto_item_commons.item_category -> lto_items.item_category ----------
CREATE OR REPLACE FUNCTION public.lto_item_commons_sync_category() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.lto_items
     SET item_category = NEW.item_category
   WHERE common_uuid = NEW.uuid
     AND item_category IS DISTINCT FROM NEW.item_category;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lto_item_commons_sync_category ON public.lto_item_commons;
CREATE TRIGGER lto_item_commons_sync_category AFTER UPDATE OF item_category ON public.lto_item_commons
  FOR EACH ROW WHEN (OLD.item_category IS DISTINCT FROM NEW.item_category)
  EXECUTE FUNCTION public.lto_item_commons_sync_category();

COMMIT;

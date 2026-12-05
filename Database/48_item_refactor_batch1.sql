-- =====================================================================
-- 48_item_refactor_batch1.sql   (Item refactor -- Batch 1: DB foundation)
--
-- Target model
--   lto_item_commons  one row per common item name: common_item_name, hsn_code,
--                     gst_percent (default 18), unit, purchaser, item_category,
--                     calibration_certificate_format, otp_is_value
--   lto_items         one row per sellable item (unchanged uuid / item_name /
--                     item_code, so every other app keeps working) + new columns:
--                     common_uuid (FK), type (basic | lite_series | ut_series),
--                     rate, reseller_rate, technical_specs, img, video, remarks,
--                     usage_count, search_text
--
-- This batch is additive only: nothing is dropped, lto_item_specs stays and is
-- mirrored into lto_items (basic row) by a trigger until every app has moved.
--
-- Commons: created here from the item name with a trailing " LITE" / " UT"
-- removed (temporary grouping). The final common_item_name / item_category list
-- from the business is applied later (Batch 7) and re-points common_uuid.
-- The 41 items that hold lite/ut spec rows on the same item are NOT split
-- (exported to Database/exports/41_items_with_lite_ut_specs.csv).
--
-- One transaction.
-- =====================================================================

BEGIN;

-- ---------- 1. commons table ----------
CREATE TABLE IF NOT EXISTS public.lto_item_commons (
  uuid                            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  common_item_name                text NOT NULL,
  hsn_code                        text,
  gst_percent                     numeric NOT NULL DEFAULT 18,
  unit                            text,
  purchaser                       text,
  item_category                   text,
  calibration_certificate_format  text,
  otp_is_value                    text,
  created_at                      timestamptz NOT NULL DEFAULT now(),
  updated_at                      timestamptz NOT NULL DEFAULT now(),
  updated_by                      text
);
CREATE UNIQUE INDEX IF NOT EXISTS lto_item_commons_name_uq
  ON public.lto_item_commons (upper(btrim(common_item_name)));
CREATE INDEX IF NOT EXISTS lto_item_commons_name_trgm
  ON public.lto_item_commons USING gin (upper(common_item_name) gin_trgm_ops);

ALTER TABLE public.lto_item_commons ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS allow_all_anon_authenticated ON public.lto_item_commons;
CREATE POLICY allow_all_anon_authenticated ON public.lto_item_commons
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ---------- 2. new columns on lto_items ----------
ALTER TABLE public.lto_items
  ADD COLUMN IF NOT EXISTS common_uuid     uuid REFERENCES public.lto_item_commons(uuid) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS type            text NOT NULL DEFAULT 'basic',
  ADD COLUMN IF NOT EXISTS rate            numeric,
  ADD COLUMN IF NOT EXISTS reseller_rate   numeric,
  ADD COLUMN IF NOT EXISTS technical_specs text,
  ADD COLUMN IF NOT EXISTS img             text,
  ADD COLUMN IF NOT EXISTS video           text,
  ADD COLUMN IF NOT EXISTS remarks         text,
  ADD COLUMN IF NOT EXISTS usage_count     integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS search_text     text
    GENERATED ALWAYS AS (upper(item_name || ' ' || coalesce(item_code, ''))) STORED;

ALTER TABLE public.lto_items DROP CONSTRAINT IF EXISTS lto_items_type_check;
ALTER TABLE public.lto_items ADD CONSTRAINT lto_items_type_check
  CHECK (type IN ('basic', 'lite_series', 'ut_series'));

CREATE INDEX IF NOT EXISTS lto_items_common_uuid_idx ON public.lto_items (common_uuid);
CREATE INDEX IF NOT EXISTS lto_items_search_trgm ON public.lto_items USING gin (search_text gin_trgm_ops);
CREATE INDEX IF NOT EXISTS lto_items_name_key_idx ON public.lto_items (upper(btrim(item_name)));
CREATE INDEX IF NOT EXISTS lto_items_usage_idx ON public.lto_items (usage_count DESC);

-- ---------- 3. helpers ----------
-- "X LITE" / "X UT" -> "X"
CREATE OR REPLACE FUNCTION public.lto_item_base_name(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(regexp_replace(btrim(coalesce(p_name, '')), '\s+(LITE|UT)$', '', 'i'))
$$;

CREATE OR REPLACE FUNCTION public.lto_item_type_from_name(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN btrim(coalesce(p_name, '')) ~* '\sLITE$' THEN 'lite_series'
              WHEN btrim(coalesce(p_name, '')) ~* '\sUT$'   THEN 'ut_series'
              ELSE 'basic' END
$$;

-- ---------- 4. type + specs into lto_items ----------
UPDATE public.lto_items SET type = public.lto_item_type_from_name(item_name);

UPDATE public.lto_items i
   SET rate = s.rate, reseller_rate = s.reseller_rate, technical_specs = s.technical_specs,
       img = s.img, video = s.video, remarks = s.remarks
  FROM public.lto_item_specs s
 WHERE s.item_uuid = i.uuid AND s.type = 'basic';

-- ---------- 5. temporary commons (replaced by the business list in Batch 7) ----------
-- Common details are taken from the plain (basic) item when there is one.
INSERT INTO public.lto_item_commons
  (common_item_name, unit, purchaser, item_category, calibration_certificate_format, otp_is_value)
SELECT DISTINCT ON (upper(public.lto_item_base_name(item_name)))
       public.lto_item_base_name(item_name), unit, purchaser, nullif(btrim(item_category), ''),
       calibration_certificate_format, otp_is_value
  FROM public.lto_items
 ORDER BY upper(public.lto_item_base_name(item_name)),
          (type = 'basic') DESC, (purchaser IS NOT NULL) DESC, item_name
ON CONFLICT DO NOTHING;

UPDATE public.lto_items i
   SET common_uuid = c.uuid
  FROM public.lto_item_commons c
 WHERE upper(btrim(c.common_item_name)) = upper(public.lto_item_base_name(i.item_name))
   AND i.common_uuid IS NULL;

-- ---------- 6. usage count (for "most used first") ----------
-- Every quotation line, matched by item name; lines saved under a name that was
-- later renamed (lto_item_renames) count for the renamed item too.
WITH lines AS (
  SELECT upper(btrim(q.item_name)) AS k, count(*) AS n
    FROM public.lto_make_quotation_items q GROUP BY 1
), mapped AS (
  SELECT upper(btrim(i.item_name)) AS k, l.n FROM lines l
    JOIN public.lto_items i ON upper(btrim(i.item_name)) = l.k
  UNION ALL
  SELECT upper(btrim(r.new_name)), l.n FROM lines l
    JOIN public.lto_item_renames r ON upper(btrim(r.old_name)) = l.k
)
UPDATE public.lto_items i SET usage_count = m.total
  FROM (SELECT k, sum(n)::int AS total FROM mapped GROUP BY k) m
 WHERE upper(btrim(i.item_name)) = m.k;

-- ---------- 7. triggers ----------
-- 7a. New item from any app (PFMS insert, lto_add_item, CSV): set type from the
--     name and attach / create its common.
CREATE OR REPLACE FUNCTION public.lto_items_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_common uuid;
BEGIN
  IF NEW.type IS NULL OR NEW.type = 'basic' THEN
    NEW.type := public.lto_item_type_from_name(NEW.item_name);
  END IF;
  IF NEW.common_uuid IS NULL THEN
    SELECT uuid INTO v_common FROM public.lto_item_commons
     WHERE upper(btrim(common_item_name)) = upper(public.lto_item_base_name(NEW.item_name));
    IF v_common IS NULL THEN
      INSERT INTO public.lto_item_commons
        (common_item_name, unit, purchaser, item_category, calibration_certificate_format, otp_is_value, updated_by)
      VALUES (public.lto_item_base_name(NEW.item_name), NEW.unit, NEW.purchaser, nullif(btrim(NEW.item_category), ''),
              NEW.calibration_certificate_format, NEW.otp_is_value, NEW.updated_by)
      ON CONFLICT DO NOTHING
      RETURNING uuid INTO v_common;
      IF v_common IS NULL THEN  -- created concurrently
        SELECT uuid INTO v_common FROM public.lto_item_commons
         WHERE upper(btrim(common_item_name)) = upper(public.lto_item_base_name(NEW.item_name));
      END IF;
    END IF;
    NEW.common_uuid := v_common;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS lto_items_before_insert ON public.lto_items;
CREATE TRIGGER lto_items_before_insert BEFORE INSERT ON public.lto_items
  FOR EACH ROW EXECUTE FUNCTION public.lto_items_before_insert();

-- 7b. Until every app writes lto_items directly, a basic spec row written to
--     lto_item_specs (Service apps, old ItemDetails, CSV import) is mirrored.
CREATE OR REPLACE FUNCTION public.lto_item_specs_mirror_basic() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.lto_items
     SET rate = NEW.rate, reseller_rate = NEW.reseller_rate, technical_specs = NEW.technical_specs,
         img = NEW.img, video = NEW.video, remarks = NEW.remarks
   WHERE uuid = NEW.item_uuid
     AND (rate, reseller_rate, technical_specs, img, video, remarks)
         IS DISTINCT FROM (NEW.rate, NEW.reseller_rate, NEW.technical_specs, NEW.img, NEW.video, NEW.remarks);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lto_item_specs_mirror_basic ON public.lto_item_specs;
CREATE TRIGGER lto_item_specs_mirror_basic AFTER INSERT OR UPDATE ON public.lto_item_specs
  FOR EACH ROW WHEN (NEW.type = 'basic') EXECUTE FUNCTION public.lto_item_specs_mirror_basic();

-- 7c. Usage count grows as quotations are saved (one statement per save).
--     Never blocks a quotation save.
CREATE OR REPLACE FUNCTION public.lto_quotation_items_bump_usage() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    UPDATE public.lto_items i SET usage_count = i.usage_count + c.n
      FROM (SELECT upper(btrim(item_name)) AS k, count(*)::int AS n
              FROM new_rows WHERE coalesce(is_freight, false) = false GROUP BY 1) c
     WHERE upper(btrim(i.item_name)) = c.k;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'lto usage_count bump failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lto_quotation_items_bump_usage ON public.lto_make_quotation_items;
CREATE TRIGGER lto_quotation_items_bump_usage AFTER INSERT ON public.lto_make_quotation_items
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.lto_quotation_items_bump_usage();

-- ---------- 8. search RPC ----------
-- lto_search_items(q, limit, type)
--   q empty  -> the most used commons (top p_limit)
--   q given  -> commons with at least one item whose name + code contains every
--               word of q (case-insensitive); exact code match first, then
--               names starting with q, then most used.
--   Returns one row per item of each matched common (Basic / Lite / UT together),
--   so a dropdown can group by common_uuid. p_type filters the items returned.
CREATE OR REPLACE FUNCTION public.lto_search_items(p_q text DEFAULT '', p_limit int DEFAULT 50, p_type text DEFAULT NULL)
RETURNS TABLE (
  common_uuid uuid, common_item_name text, hsn_code text, gst_percent numeric,
  item_category text, uuid uuid, item_name text, item_code text, type text, unit text,
  rate numeric, reseller_rate numeric, technical_specs text, img text, video text, remarks text,
  usage_count integer
)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_q     text := upper(btrim(coalesce(p_q, '')));
  v_words text[];
  v_first text;
  v_lim   int := least(greatest(coalesce(p_limit, 50), 1), 200);
BEGIN
  v_words := array_remove(regexp_split_to_array(v_q, '\s+'), '');
  v_first := v_words[1];

  RETURN QUERY
  WITH hits AS (
    SELECT i.common_uuid AS cu,
           max(CASE WHEN upper(btrim(i.item_code)) = v_q THEN 3
                    WHEN upper(i.item_name) LIKE v_q || '%' THEN 2
                    ELSE 1 END) AS rank_score,
           sum(i.usage_count) AS used
      FROM public.lto_items i
     WHERE i.common_uuid IS NOT NULL
       AND (v_first IS NULL OR (
             i.search_text LIKE '%' || v_first || '%'
         AND NOT EXISTS (SELECT 1 FROM unnest(v_words) w WHERE i.search_text NOT LIKE '%' || w || '%')))
     GROUP BY i.common_uuid
  ), top AS (
    SELECT h.cu, h.rank_score, h.used, c.common_item_name AS cname
      FROM hits h JOIN public.lto_item_commons c ON c.uuid = h.cu
     ORDER BY h.rank_score DESC, h.used DESC, c.common_item_name
     LIMIT v_lim
  )
  SELECT c.uuid, c.common_item_name, c.hsn_code, c.gst_percent, c.item_category,
         i.uuid, i.item_name, i.item_code, i.type, coalesce(i.unit, c.unit),
         i.rate, i.reseller_rate, i.technical_specs, i.img, i.video, i.remarks, i.usage_count
    FROM top t
    JOIN public.lto_item_commons c ON c.uuid = t.cu
    JOIN public.lto_items i ON i.common_uuid = t.cu
   WHERE p_type IS NULL OR i.type = p_type
   ORDER BY t.rank_score DESC, t.used DESC, t.cname,
            CASE i.type WHEN 'basic' THEN 0 WHEN 'lite_series' THEN 1 ELSE 2 END, i.item_name;
END $$;

GRANT EXECUTE ON FUNCTION public.lto_search_items(text, int, text) TO anon, authenticated;

COMMIT;

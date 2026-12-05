-- =====================================================================
-- 53_item_refactor_batch6.sql   (Item refactor -- Batch 6: other apps)
--
-- 1. lto_update_item_basic: Service-Support / Service-Inbound Master > Items
--    edit (name, code, rate, description). Writes ONLY those lto_items columns
--    (no img / video / remarks / reseller wiped), rejects a duplicate code.
-- 2. lto_set_item_common_fields: Purchase-FMS writes item_category and
--    purchaser to the item's COMMON (lto_item_commons), shared by its siblings.
-- 3. Common-level fields (item_category, purchaser,
--    calibration_certificate_format, otp_is_value) live on lto_item_commons;
--    lto_items keeps a synced copy until every reader has moved (Batch 8):
--      common changed -> copied to all its items
--      item changed (an app still writing lto_items) -> copied to its common
--      (and from there to the siblings)
--    Every write is guarded by IS DISTINCT FROM, so the two never loop.
--    Replaces the category-only trigger of 50_item_refactor_batch5.sql.
-- Additive only. One transaction.
-- =====================================================================

BEGIN;

-- ---------- 1. Service apps: partial item update ----------
CREATE OR REPLACE FUNCTION public.lto_update_item_basic(
  p_item_uuid uuid, p_item_name text, p_item_code text, p_rate numeric, p_technical_specs text, p_updated_by text
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_existing text;
BEGIN
  IF NULLIF(btrim(p_item_code), '') IS NOT NULL THEN
    SELECT item_name INTO v_existing FROM public.lto_items
     WHERE upper(btrim(item_code)) = upper(btrim(p_item_code)) AND uuid <> p_item_uuid LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'DUPLICATE_CODE:%', v_existing;
    END IF;
  END IF;

  UPDATE public.lto_items
     SET item_name       = btrim(p_item_name),
         item_code       = NULLIF(btrim(p_item_code), ''),
         rate            = p_rate,
         technical_specs = NULLIF(btrim(p_technical_specs), ''),
         updated_at      = now(),
         updated_by      = p_updated_by
   WHERE uuid = p_item_uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND';
  END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.lto_update_item_basic(uuid, text, text, numeric, text, text) TO anon, authenticated, service_role;

-- ---------- 2. Purchase-FMS: category / purchaser on the common ----------
CREATE OR REPLACE FUNCTION public.lto_set_item_common_fields(
  p_item_uuid uuid, p_item_category text, p_purchaser text, p_updated_by text
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_common uuid;
BEGIN
  SELECT common_uuid INTO v_common FROM public.lto_items WHERE uuid = p_item_uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND';
  END IF;
  UPDATE public.lto_item_commons
     SET item_category = NULLIF(btrim(p_item_category), ''),
         purchaser     = NULLIF(btrim(p_purchaser), ''),
         updated_at    = now(),
         updated_by    = p_updated_by
   WHERE uuid = v_common;
END $$;

GRANT EXECUTE ON FUNCTION public.lto_set_item_common_fields(uuid, text, text, text) TO anon, authenticated, service_role;

-- ---------- 3a. common -> its items ----------
DROP TRIGGER IF EXISTS lto_item_commons_sync_category ON public.lto_item_commons;
DROP FUNCTION IF EXISTS public.lto_item_commons_sync_category();

CREATE OR REPLACE FUNCTION public.lto_item_commons_sync_to_items() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.lto_items
     SET item_category = NEW.item_category,
         purchaser = NEW.purchaser,
         calibration_certificate_format = NEW.calibration_certificate_format,
         otp_is_value = NEW.otp_is_value
   WHERE common_uuid = NEW.uuid
     AND (nullif(btrim(item_category), ''), nullif(btrim(purchaser), ''), calibration_certificate_format, otp_is_value)
         IS DISTINCT FROM (NEW.item_category, NEW.purchaser, NEW.calibration_certificate_format, NEW.otp_is_value);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lto_item_commons_sync_to_items ON public.lto_item_commons;
CREATE TRIGGER lto_item_commons_sync_to_items
  AFTER UPDATE OF item_category, purchaser, calibration_certificate_format, otp_is_value ON public.lto_item_commons
  FOR EACH ROW
  WHEN ((OLD.item_category, OLD.purchaser, OLD.calibration_certificate_format, OLD.otp_is_value)
        IS DISTINCT FROM (NEW.item_category, NEW.purchaser, NEW.calibration_certificate_format, NEW.otp_is_value))
  EXECUTE FUNCTION public.lto_item_commons_sync_to_items();

-- ---------- 3b. item -> its common (apps that still write lto_items) ----------
CREATE OR REPLACE FUNCTION public.lto_items_sync_to_common() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.common_uuid IS NULL THEN RETURN NULL; END IF;
  UPDATE public.lto_item_commons c
     SET item_category = nullif(btrim(NEW.item_category), ''),
         purchaser = nullif(btrim(NEW.purchaser), ''),
         calibration_certificate_format = NEW.calibration_certificate_format,
         otp_is_value = NEW.otp_is_value,
         updated_at = now()
   WHERE c.uuid = NEW.common_uuid
     AND (c.item_category, c.purchaser, c.calibration_certificate_format, c.otp_is_value)
         IS DISTINCT FROM (nullif(btrim(NEW.item_category), ''), nullif(btrim(NEW.purchaser), ''), NEW.calibration_certificate_format, NEW.otp_is_value);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lto_items_sync_to_common_upd ON public.lto_items;
CREATE TRIGGER lto_items_sync_to_common_upd
  AFTER UPDATE OF item_category, purchaser, calibration_certificate_format, otp_is_value ON public.lto_items
  FOR EACH ROW
  WHEN ((nullif(btrim(OLD.item_category), ''), nullif(btrim(OLD.purchaser), ''), OLD.calibration_certificate_format, OLD.otp_is_value)
        IS DISTINCT FROM (nullif(btrim(NEW.item_category), ''), nullif(btrim(NEW.purchaser), ''), NEW.calibration_certificate_format, NEW.otp_is_value))
  EXECUTE FUNCTION public.lto_items_sync_to_common();

COMMIT;

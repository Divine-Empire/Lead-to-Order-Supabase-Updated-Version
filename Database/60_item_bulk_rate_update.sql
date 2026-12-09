-- Item Master: bulk Rate / Reseller Rate update.
--
--   lto_item_rate_log           one row per item changed by a bulk update (old -> new, who, when in IST)
--   lto_bulk_update_item_rates  applies a whole batch in ONE transaction (a plpgsql function is atomic:
--                               any error rolls the entire batch back) and writes the log rows.
--
-- p_changes: [{"uuid": "...", "rate": 120.5, "reseller_rate": 100}, ...]
--   A key that is absent leaves that column unchanged; an explicit null clears it.
-- Also sets lto_items.updated_by / updated_at (same as a normal item save).
-- Returns the number of items actually changed (rows whose values did not differ are skipped).

CREATE TABLE IF NOT EXISTS public.lto_item_rate_log (
  id                 bigserial PRIMARY KEY,
  batch_id           uuid        NOT NULL,
  item_uuid          uuid        NOT NULL,
  item_code          text,
  item_name          text,
  old_rate           numeric,
  new_rate           numeric,
  old_reseller_rate  numeric,
  new_reseller_rate  numeric,
  updated_by         text,                                   -- user's full name
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_at_ist     timestamp   NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')
);
CREATE INDEX IF NOT EXISTS idx_lto_item_rate_log_item  ON public.lto_item_rate_log (item_uuid, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_lto_item_rate_log_batch ON public.lto_item_rate_log (batch_id);

ALTER TABLE public.lto_item_rate_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lto_item_rate_log_all ON public.lto_item_rate_log;
CREATE POLICY lto_item_rate_log_all ON public.lto_item_rate_log FOR ALL USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.lto_bulk_update_item_rates(p_changes jsonb, p_updated_by text)
RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  v_batch   uuid := gen_random_uuid();
  v_now     timestamptz := now();
  v_ist     timestamp := (now() AT TIME ZONE 'Asia/Kolkata');
  v_count   integer := 0;
  r         record;
  v_old     public.lto_items%ROWTYPE;
  v_rate    numeric;
  v_resell  numeric;
BEGIN
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'NO_CHANGES';
  END IF;

  FOR r IN SELECT value AS j FROM jsonb_array_elements(p_changes) LOOP
    SELECT * INTO v_old FROM public.lto_items WHERE uuid = (r.j->>'uuid')::uuid FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_NOT_FOUND:%', r.j->>'uuid';
    END IF;

    v_rate   := CASE WHEN r.j ? 'rate'          THEN (r.j->>'rate')::numeric          ELSE v_old.rate          END;
    v_resell := CASE WHEN r.j ? 'reseller_rate' THEN (r.j->>'reseller_rate')::numeric ELSE v_old.reseller_rate END;

    IF coalesce(v_rate, 0) < 0 OR coalesce(v_resell, 0) < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_RATE:%', v_old.item_name;
    END IF;

    IF v_rate IS DISTINCT FROM v_old.rate OR v_resell IS DISTINCT FROM v_old.reseller_rate THEN
      UPDATE public.lto_items
         SET rate = v_rate, reseller_rate = v_resell, updated_at = v_now, updated_by = p_updated_by
       WHERE uuid = v_old.uuid;

      INSERT INTO public.lto_item_rate_log
        (batch_id, item_uuid, item_code, item_name, old_rate, new_rate, old_reseller_rate, new_reseller_rate,
         updated_by, updated_at, updated_at_ist)
      VALUES
        (v_batch, v_old.uuid, v_old.item_code, v_old.item_name, v_old.rate, v_rate, v_old.reseller_rate, v_resell,
         p_updated_by, v_now, v_ist);
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END $$;

GRANT EXECUTE ON FUNCTION public.lto_bulk_update_item_rates(jsonb, text) TO anon, authenticated;

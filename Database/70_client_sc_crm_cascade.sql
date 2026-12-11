-- =====================================================================
-- 70_client_sc_crm_cascade.sql
--
-- lto_client_master is the source of truth for SC / CRM. When a client's
-- SC/CRM changes, its OPEN leads (Call Tracker or Enquiry Tracker) and OPEN
-- enquiries follow. Records are matched by company name (lower-cased,
-- whitespace collapsed) because lto_leads / lto_enquiries have no company_id.
--
--   lto_client_open_records(company)               open leads + enquiries of a company
--   lto_client_sc_crm_impact(client_uuid, sc, crm) what WOULD change (read-only; the UI
--                                                  shows it before the admin confirms)
--   lto_client_apply_sc_crm(client_uuid, sc, crm)  applies it + writes lto_sc_crm_change_log
--
-- A blank new SC / CRM never overwrites anything. For a lead the SC is written
-- to lto_leads.sc_name AND to the latest lto_call_tracker_for_leads row (the
-- pending lists show that row's sc_name as "assigned to").
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.lto_sc_crm_change_log (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  client_uuid   uuid,
  company_name  text,
  record_type   text        NOT NULL CHECK (record_type IN ('lead', 'enquiry')),
  record_id     uuid        NOT NULL,
  record_no     text,
  old_sc        text,
  new_sc        text,
  old_crm       text,
  new_crm       text,
  source        text
);
CREATE INDEX IF NOT EXISTS lto_sc_crm_change_log_created_idx ON public.lto_sc_crm_change_log (created_at DESC);
CREATE INDEX IF NOT EXISTS lto_sc_crm_change_log_client_idx  ON public.lto_sc_crm_change_log (client_uuid);

ALTER TABLE public.lto_sc_crm_change_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS allow_all_anon_authenticated ON public.lto_sc_crm_change_log;
CREATE POLICY allow_all_anon_authenticated ON public.lto_sc_crm_change_log
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.lto_client_open_records(p_company text)
RETURNS TABLE (kind text, rec_id uuid, rec_no text, stage text, cur_sc text, cur_crm text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  WITH k AS (SELECT lower(btrim(regexp_replace(coalesce(p_company, ''), '\s+', ' ', 'g'))) AS n)
  SELECT 'lead'::text, l.id, l.lead_no::text,
         CASE WHEN EXISTS (SELECT 1 FROM call_tracker_pending_view v WHERE v.record_id = l.id)
              THEN 'Call Tracker' ELSE 'Enquiry Tracker' END,
         COALESCE((SELECT ct.sc_name FROM lto_call_tracker_for_leads ct WHERE ct.lead_id = l.id ORDER BY ct.created_at DESC LIMIT 1), l.sc_name)::text,
         l.crm_name::text
    FROM lto_leads l, k
   WHERE k.n <> ''
     AND lower(btrim(regexp_replace(coalesce(l.company_name, ''), '\s+', ' ', 'g'))) = k.n
     AND (EXISTS (SELECT 1 FROM call_tracker_pending_view v WHERE v.record_id = l.id)
          OR EXISTS (SELECT 1 FROM enquiry_pending_view v WHERE v.source_type = 'lead' AND v.record_id = l.id))
  UNION ALL
  SELECT 'enquiry'::text, e.id, e.enquiry_no::text, 'Enquiry Tracker',
         e.sales_coordinator_name::text, e.crm_name::text
    FROM lto_enquiries e, k
   WHERE k.n <> ''
     AND lower(btrim(regexp_replace(coalesce(e.company_name, ''), '\s+', ' ', 'g'))) = k.n
     AND EXISTS (SELECT 1 FROM enquiry_pending_view v WHERE v.source_type = 'enquiry' AND v.record_id = e.id);
$$;

CREATE OR REPLACE FUNCTION public.lto_client_sc_crm_impact(p_client_uuid uuid, p_new_sc text, p_new_crm text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  v_company text;
  v_sc  text := nullif(btrim(coalesce(p_new_sc, '')), '');
  v_crm text := nullif(btrim(coalesce(p_new_crm, '')), '');
BEGIN
  SELECT company_name INTO v_company FROM lto_client_master WHERE uuid = p_client_uuid;
  RETURN jsonb_build_object(
    'company', v_company,
    'records', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'no', r.rec_no, 'stage', r.stage, 'sc', r.cur_sc, 'crm', r.cur_crm)
                       ORDER BY r.kind, r.rec_no)
        FROM lto_client_open_records(v_company) r
       WHERE (v_sc  IS NOT NULL AND r.cur_sc  IS DISTINCT FROM v_sc)
          OR (v_crm IS NOT NULL AND r.cur_crm IS DISTINCT FROM v_crm)
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.lto_client_apply_sc_crm(
  p_client_uuid uuid, p_new_sc text, p_new_crm text, p_source text DEFAULT 'client master change')
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_company text;
  v_sc  text := nullif(btrim(coalesce(p_new_sc, '')), '');
  v_crm text := nullif(btrim(coalesce(p_new_crm, '')), '');
  r record;
  v_leads int := 0;
  v_enqs  int := 0;
BEGIN
  SELECT company_name INTO v_company FROM lto_client_master WHERE uuid = p_client_uuid;
  IF v_company IS NULL OR (v_sc IS NULL AND v_crm IS NULL) THEN
    RETURN jsonb_build_object('leads', 0, 'enquiries', 0);
  END IF;

  FOR r IN
    SELECT * FROM lto_client_open_records(v_company) o
     WHERE (v_sc  IS NOT NULL AND o.cur_sc  IS DISTINCT FROM v_sc)
        OR (v_crm IS NOT NULL AND o.cur_crm IS DISTINCT FROM v_crm)
  LOOP
    INSERT INTO lto_sc_crm_change_log (client_uuid, company_name, record_type, record_id, record_no, old_sc, new_sc, old_crm, new_crm, source)
    VALUES (p_client_uuid, v_company, r.kind, r.rec_id, r.rec_no, r.cur_sc, COALESCE(v_sc, r.cur_sc), r.cur_crm, COALESCE(v_crm, r.cur_crm), p_source);

    IF r.kind = 'lead' THEN
      UPDATE lto_leads SET sc_name = COALESCE(v_sc, sc_name), crm_name = COALESCE(v_crm, crm_name) WHERE id = r.rec_id;
      IF v_sc IS NOT NULL THEN
        UPDATE lto_call_tracker_for_leads SET sc_name = v_sc
         WHERE id = (SELECT x.id FROM lto_call_tracker_for_leads x WHERE x.lead_id = r.rec_id ORDER BY x.created_at DESC LIMIT 1);
      END IF;
      v_leads := v_leads + 1;
    ELSE
      UPDATE lto_enquiries SET sales_coordinator_name = COALESCE(v_sc, sales_coordinator_name), crm_name = COALESCE(v_crm, crm_name) WHERE id = r.rec_id;
      v_enqs := v_enqs + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('leads', v_leads, 'enquiries', v_enqs);
END;
$$;

GRANT EXECUTE ON FUNCTION public.lto_client_open_records(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lto_client_sc_crm_impact(uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lto_client_apply_sc_crm(uuid, text, text, text) TO anon, authenticated;

COMMIT;

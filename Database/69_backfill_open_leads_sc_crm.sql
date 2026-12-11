-- =====================================================================
-- 69_backfill_open_leads_sc_crm.sql
--
-- One-off data fix. Open leads (still in Call Tracker or Enquiry Tracker)
-- take their SC / CRM from lto_client_master, matched by company name
-- (lower-cased, whitespace collapsed; lto_leads has no company_id).
--   * lto_leads.sc_name, lto_leads.crm_name
--   * latest lto_call_tracker_for_leads row's sc_name (this is what the
--     pending lists show as "assigned to")
-- Blank / differing values are overwritten with the master's. Skipped:
-- no master match, duplicate master names with different SC/CRM, master
-- SC/CRM blank (never overwritten with blank).
-- Backups: bk_lto_leads_sc_crm_20261211, bk_call_tracker_leads_sc_20261211
-- =====================================================================
BEGIN;

CREATE TEMP TABLE _open AS
SELECT l.id AS lead_id
  FROM lto_leads l
 WHERE EXISTS (SELECT 1 FROM call_tracker_pending_view v WHERE v.record_id = l.id)
    OR EXISTS (SELECT 1 FROM enquiry_pending_view v WHERE v.source_type = 'lead' AND v.record_id = l.id);

CREATE TEMP TABLE _cm AS
SELECT lower(btrim(regexp_replace(company_name, '\s+', ' ', 'g'))) AS k,
       min(nullif(btrim(sc_name), ''))  AS sc,
       min(nullif(btrim(crm_name), '')) AS crm
  FROM lto_client_master
 GROUP BY 1
HAVING count(DISTINCT coalesce(sc_name, '') || '|' || coalesce(crm_name, '')) = 1;

CREATE TEMP TABLE _target AS
SELECT o.lead_id, c.sc, c.crm
  FROM _open o
  JOIN lto_leads l ON l.id = o.lead_id
  JOIN _cm c ON c.k = lower(btrim(regexp_replace(l.company_name, '\s+', ' ', 'g')));

CREATE TABLE public.bk_lto_leads_sc_crm_20261211 AS
SELECT l.id, l.lead_no, l.sc_name, l.crm_name FROM lto_leads l JOIN _target t ON t.lead_id = l.id;

CREATE TABLE public.bk_call_tracker_leads_sc_20261211 AS
SELECT ct.id, ct.lead_id, ct.sc_name
  FROM lto_call_tracker_for_leads ct
  JOIN _target t ON t.lead_id = ct.lead_id
 WHERE ct.id = (SELECT x.id FROM lto_call_tracker_for_leads x WHERE x.lead_id = ct.lead_id ORDER BY x.created_at DESC LIMIT 1);

UPDATE lto_leads l
   SET sc_name  = COALESCE(t.sc,  l.sc_name),
       crm_name = COALESCE(t.crm, l.crm_name)
  FROM _target t
 WHERE t.lead_id = l.id
   AND ((t.sc  IS NOT NULL AND l.sc_name  IS DISTINCT FROM t.sc)
     OR (t.crm IS NOT NULL AND l.crm_name IS DISTINCT FROM t.crm));

UPDATE lto_call_tracker_for_leads ct
   SET sc_name = t.sc
  FROM _target t
 WHERE t.lead_id = ct.lead_id AND t.sc IS NOT NULL
   AND ct.id IN (SELECT id FROM public.bk_call_tracker_leads_sc_20261211)
   AND ct.sc_name IS DISTINCT FROM t.sc;

COMMIT;

-- Field Sales section of the dashboard: one row per field person, plus a team row (person = '').
--   p_persons  NULL = everyone an enquiry or lead below is assigned to, except SCs (lto_dropdown sc_name) and HODs/admins (login,
--              lto_dropdown approved_by), plus the FOS Report list so a field person without open enquiries stays; else only these names.
-- SECURITY DEFINER: the browser role cannot read login; only names and totals are returned.
-- An enquiry or lead counts for its receiver in today_* (created today, IST) and for its assigned persons in all the others;
-- a lead's persons are those of its last Call Tracker row that names any. With several persons it counts for each of them,
-- but once in the team row.
-- quote_* = the last make-quotation row was made today (one per enquiry, however many quotations it got).
-- recent_* / older_* = no order decision yet, created within the last 60 days or before; open_* = both together, only for
-- pages opened before the dashboard had the two cards.
-- received_* / lost_* = the last order decision was made today.
-- visit_count / visit_types = field_sales_form rows created this week (Monday 00:00 IST till now), in total and per type;
-- every type of the visit form's dropdown is listed, also with 0. assigned_visit_count = lto_assigned_to_field_person rows
-- created this week. Everyone with a visit counts here, also someone the list above leaves out.
-- value = items (without freight and tax) of the last make-quotation row's quotation number, or the value typed there
-- when that number has no items; received and lost use the typed value. The same rules as 77, so the SC cards agree.
BEGIN;
-- the output columns changed, which CREATE OR REPLACE cannot do
DROP FUNCTION IF EXISTS public.lto_dashboard_field_sales(text[]);
CREATE FUNCTION public.lto_dashboard_field_sales(p_persons text[] DEFAULT NULL)
RETURNS TABLE (person text, today_count bigint, today_value numeric, open_count bigint, open_value numeric,
               visit_count bigint, visit_types jsonb, assigned_visit_count bigint,
               quote_count bigint, quote_value numeric,
               recent_count bigint, recent_value numeric, older_count bigint, older_value numeric,
               received_count bigint, received_value numeric, lost_count bigint, lost_value numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date - interval '330 minutes' AS day_start),
tracker AS (
  SELECT enquiry_id AS rid, id, created_at, current_stage, is_order_received_status AS status, quotation_value_without_tax AS val, quotation_number AS quote_no
    FROM lto_enquiry_tracker WHERE enquiry_id IS NOT NULL
  UNION ALL
  SELECT lead_id, id, created_at, current_stage, is_order_received_status, quotation_value_without_tax, quotation_number
    FROM lto_enquiry_tracker_for_leads WHERE lead_id IS NOT NULL
),
-- imported rows of one record share a timestamp; then the later stage is the newer one
decisions AS (
  SELECT DISTINCT ON (rid) rid, lower(btrim(status)) AS decision, created_at AS decided_at
    FROM tracker WHERE btrim(status) <> ''
   ORDER BY rid, created_at DESC, CASE current_stage WHEN 'order-status' THEN 3 WHEN 'order-expected' THEN 2 WHEN 'make-quotation' THEN 1 ELSE 0 END DESC, id
),
quotes AS (
  SELECT DISTINCT ON (rid) rid, created_at AS quoted_at, val, btrim(quote_no) AS quote_no
    FROM tracker WHERE current_stage = 'make-quotation' ORDER BY rid, created_at DESC, id
),
records AS (
  SELECT id, created_at, enquiry_receiver_name AS receiver, enquiry_assign_to_person AS persons, true AS in_tracker FROM lto_enquiries
  UNION ALL
  SELECT l.id, l.created_at, l.lead_receiver_name,
         (SELECT c.enquiry_assign_to_person FROM lto_call_tracker_for_leads c
           WHERE c.lead_id = l.id AND cardinality(c.enquiry_assign_to_person) > 0 ORDER BY c.created_at DESC, c.id LIMIT 1),
         EXISTS (SELECT 1 FROM tracker t WHERE t.rid = l.id)
    FROM lto_leads l
),
facts AS (
  SELECT * FROM (
    SELECT r.id, r.receiver, r.persons, q.val, q.quote_no,
           r.created_at >= d.day_start AS is_new,
           r.in_tracker AND x.rid IS NULL AS is_open,
           r.created_at >= d.day_start - interval '60 days' AS recent,
           coalesce(q.quoted_at >= d.day_start, false) AS is_quoted,
           CASE WHEN x.decided_at >= d.day_start THEN x.decision END AS closed
      FROM records r CROSS JOIN d LEFT JOIN decisions x ON x.rid = r.id LEFT JOIN quotes q ON q.rid = r.id) f
   WHERE is_new OR is_open OR is_quoted OR closed IS NOT NULL
),
assigned AS (
  SELECT f.id, upper(btrim(a.n, E' \r\n\t')) AS person
    FROM facts f CROSS JOIN LATERAL unnest(f.persons) a(n) WHERE is_open OR is_quoted OR closed IS NOT NULL
),
people AS (
  SELECT DISTINCT upper(btrim(n, E' \r\n\t')) AS person FROM (
    SELECT unnest(p_persons)
    UNION ALL SELECT value FROM lto_dropdown WHERE p_persons IS NULL AND category = 'report_person_fos'
    UNION ALL (
      SELECT person FROM assigned WHERE p_persons IS NULL
      EXCEPT SELECT upper(btrim(value)) FROM lto_dropdown WHERE category IN ('sc_name', 'approved_by')
      EXCEPT SELECT upper(btrim(full_name)) FROM login WHERE is_hod OR job_role IN ('sc', 'admin'))
  ) x(n) WHERE btrim(n, E' \r\n\t') <> ''
),
hits AS (
  SELECT p.person, f.id, true AS as_receiver, false AS as_assigned
    FROM facts f JOIN people p ON p.person = upper(btrim(f.receiver, E' \r\n\t')) WHERE f.is_new
  UNION ALL
  SELECT person, id, false, true FROM assigned JOIN people USING (person)
),
week AS (SELECT date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AS start),
visits AS (
  SELECT v.person, v.kind, count(*) AS n
    FROM (SELECT upper(btrim(f.sales_person_name, E' \r\n\t')) AS person, btrim(f.visit_type) AS kind
            FROM field_sales_form f, week WHERE f.created_at >= week.start) v
   WHERE p_persons IS NULL OR v.person IN (SELECT person FROM people)
   GROUP BY 1, 2
),
assigned_visits AS (
  SELECT v.id, v.person
    FROM (SELECT a.id, upper(btrim(n, E' \r\n\t')) AS person
            FROM lto_assigned_to_field_person a CROSS JOIN week CROSS JOIN LATERAL unnest(a.assigned_to) n
           WHERE a.created_at >= week.start) v
   WHERE p_persons IS NULL OR v.person IN (SELECT person FROM people)
),
per_person AS (
  SELECT h.person, h.id, bool_or(as_receiver) AS as_receiver, bool_or(as_assigned) AS as_assigned FROM hits h GROUP BY 1, 2
  UNION ALL
  SELECT '', h.id, bool_or(as_receiver), bool_or(as_assigned) FROM hits h GROUP BY h.id
  UNION ALL
  -- the team and everyone listed get a row, also without enquiries
  SELECT x.person, NULL, false, false
    FROM (SELECT '' AS person UNION SELECT p.person FROM people p UNION SELECT v.person FROM visits v UNION SELECT a.person FROM assigned_visits a) x
),
valued AS (
  SELECT f.*, coalesce((SELECT sum(i.amount) FROM lto_make_quotation_items i
                         WHERE btrim(i.quotation_no) = f.quote_no AND i.is_freight IS NOT TRUE), f.val) AS value
    FROM facts f WHERE f.id IN (SELECT id FROM hits)
)
SELECT r.person,
       count(*) FILTER (WHERE as_receiver), coalesce(sum(value) FILTER (WHERE as_receiver), 0),
       count(*) FILTER (WHERE as_assigned AND is_open), coalesce(sum(value) FILTER (WHERE as_assigned AND is_open), 0),
       (SELECT coalesce(sum(v.n), 0)::bigint FROM visits v WHERE r.person IN ('', v.person)),
       (SELECT jsonb_object_agg(k.kind, k.n) FROM (
          SELECT x.kind, sum(x.n) AS n FROM (
            SELECT btrim(d.value) AS kind, 0 AS n FROM lto_dropdown d WHERE d.category = 'fos_type_of_visit'
            UNION ALL SELECT v.kind, v.n FROM visits v WHERE r.person IN ('', v.person)) x
           GROUP BY x.kind) k),
       (SELECT count(DISTINCT a.id) FROM assigned_visits a WHERE r.person IN ('', a.person)),
       count(*) FILTER (WHERE as_assigned AND is_quoted), coalesce(sum(value) FILTER (WHERE as_assigned AND is_quoted), 0),
       count(*) FILTER (WHERE as_assigned AND is_open AND recent), coalesce(sum(value) FILTER (WHERE as_assigned AND is_open AND recent), 0),
       count(*) FILTER (WHERE as_assigned AND is_open AND recent IS NOT TRUE), coalesce(sum(value) FILTER (WHERE as_assigned AND is_open AND recent IS NOT TRUE), 0),
       count(*) FILTER (WHERE as_assigned AND closed = 'yes'), coalesce(sum(val) FILTER (WHERE as_assigned AND closed = 'yes'), 0),
       count(*) FILTER (WHERE as_assigned AND closed = 'no'), coalesce(sum(val) FILTER (WHERE as_assigned AND closed = 'no'), 0)
  FROM per_person r LEFT JOIN valued USING (id)
 GROUP BY r.person ORDER BY r.person;
$$;
GRANT EXECUTE ON FUNCTION public.lto_dashboard_field_sales(text[]) TO anon, authenticated, service_role;
COMMIT;

-- Field Sales section of the dashboard: one row per field person, plus a team row (person = '').
--   p_persons  NULL = everyone an open enquiry is assigned to, except SCs (lto_dropdown sc_name) and HODs/admins (login,
--              lto_dropdown approved_by), plus the FOS Report list so a field person without open enquiries stays; else only these names.
-- SECURITY DEFINER: the browser role cannot read login; only names and totals are returned.
-- today_* = enquiries created today (IST) that the person received; open_* = enquiries without an order decision
-- that are assigned to the person. An enquiry of several persons counts for each of them, but once in the team row.
-- visit_count / visit_types = field_sales_form rows created this week (Monday 00:00 IST till now), in total and per type;
-- every type of the visit form's dropdown is listed, also with 0. assigned_visit_count = lto_assigned_to_field_person rows
-- created this week. Everyone with a visit counts here, also someone the list above leaves out.
-- value = items (without freight and tax) of the last make-quotation row's quotation number, or the value typed there
-- when that number has no items; the same rule as pipeline_value in 77.
BEGIN;
-- the output columns changed, which CREATE OR REPLACE cannot do
DROP FUNCTION IF EXISTS public.lto_dashboard_field_sales(text[]);
CREATE FUNCTION public.lto_dashboard_field_sales(p_persons text[] DEFAULT NULL)
RETURNS TABLE (person text, today_count bigint, today_value numeric, open_count bigint, open_value numeric,
               visit_count bigint, visit_types jsonb, assigned_visit_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH assigned AS (
  SELECT e.id, upper(btrim(a.n, E' \r\n\t')) AS person
    FROM lto_enquiries e CROSS JOIN LATERAL unnest(e.enquiry_assign_to_person) a(n)
   WHERE NOT EXISTS (SELECT 1 FROM lto_enquiry_tracker t WHERE t.enquiry_id = e.id AND btrim(t.is_order_received_status) <> '')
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
  SELECT p.person, e.id, true AS is_today, false AS is_open
    FROM lto_enquiries e JOIN people p ON p.person = upper(btrim(e.enquiry_receiver_name, E' \r\n\t'))
   WHERE e.created_at >= (now() AT TIME ZONE 'Asia/Kolkata')::date - interval '330 minutes'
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
  SELECT h.person, h.id, bool_or(is_today) AS is_today, bool_or(is_open) AS is_open FROM hits h GROUP BY 1, 2
  UNION ALL
  SELECT '', h.id, bool_or(is_today), bool_or(is_open) FROM hits h GROUP BY h.id
  UNION ALL
  -- the team and everyone listed get a row, also without enquiries
  SELECT x.person, NULL, false, false
    FROM (SELECT '' AS person UNION SELECT p.person FROM people p UNION SELECT v.person FROM visits v UNION SELECT a.person FROM assigned_visits a) x
),
quoted AS (
  SELECT h.id, coalesce((SELECT sum(i.amount) FROM lto_make_quotation_items i
                          WHERE btrim(i.quotation_no) = q.quote_no AND i.is_freight IS NOT TRUE), q.typed) AS value
    FROM (SELECT DISTINCT id FROM hits) h
    CROSS JOIN LATERAL (SELECT btrim(t.quotation_number) AS quote_no, t.quotation_value_without_tax AS typed
                          FROM lto_enquiry_tracker t WHERE t.enquiry_id = h.id AND t.current_stage = 'make-quotation'
                         ORDER BY t.created_at DESC, t.id LIMIT 1) q
)
SELECT r.person,
       count(*) FILTER (WHERE is_today), coalesce(sum(q.value) FILTER (WHERE is_today), 0),
       count(*) FILTER (WHERE is_open), coalesce(sum(q.value) FILTER (WHERE is_open), 0),
       (SELECT coalesce(sum(v.n), 0)::bigint FROM visits v WHERE r.person IN ('', v.person)),
       (SELECT jsonb_object_agg(k.kind, k.n) FROM (
          SELECT x.kind, sum(x.n) AS n FROM (
            SELECT btrim(d.value) AS kind, 0 AS n FROM lto_dropdown d WHERE d.category = 'fos_type_of_visit'
            UNION ALL SELECT v.kind, v.n FROM visits v WHERE r.person IN ('', v.person)) x
           GROUP BY x.kind) k),
       (SELECT count(DISTINCT a.id) FROM assigned_visits a WHERE r.person IN ('', a.person))
  FROM per_person r LEFT JOIN quoted q USING (id)
 GROUP BY r.person ORDER BY r.person;
$$;
GRANT EXECUTE ON FUNCTION public.lto_dashboard_field_sales(text[]) TO anon, authenticated, service_role;
COMMIT;

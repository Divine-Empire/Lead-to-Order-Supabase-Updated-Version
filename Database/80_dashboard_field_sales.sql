-- Field Sales section of the dashboard: one row per field person, plus a team row (person = '').
--   p_persons  NULL = every field person (job role field_sales, or in the FOS lists of lto_dropdown), else only these names.
-- today_* = enquiries created today (IST) that the person received; open_* = enquiries without an order decision
-- that are assigned to the person. An enquiry of several persons counts for each of them, but once in the team row.
-- value = items (without freight and tax) of the last make-quotation row's quotation number, or the value typed there
-- when that number has no items; the same rule as pipeline_value in 77.
-- SECURITY DEFINER: the browser role cannot read login; only names and totals are returned.
CREATE OR REPLACE FUNCTION public.lto_dashboard_field_sales(p_persons text[] DEFAULT NULL)
RETURNS TABLE (person text, today_count bigint, today_value numeric, open_count bigint, open_value numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH people AS (
  SELECT DISTINCT upper(btrim(n, E' \r\n\t')) AS person FROM (
    SELECT unnest(p_persons)
    UNION ALL SELECT full_name FROM login WHERE p_persons IS NULL AND job_role = 'field_sales'
    UNION ALL SELECT value FROM lto_dropdown WHERE p_persons IS NULL AND category IN ('fos_sales_person_name', 'report_person_fos')
  ) x(n) WHERE btrim(n, E' \r\n\t') <> ''
),
hits AS (
  SELECT p.person, e.id, true AS is_today, false AS is_open
    FROM lto_enquiries e JOIN people p ON p.person = upper(btrim(e.enquiry_receiver_name, E' \r\n\t'))
   WHERE e.created_at >= (now() AT TIME ZONE 'Asia/Kolkata')::date - interval '330 minutes'
  UNION ALL
  SELECT p.person, e.id, false, true
    FROM lto_enquiries e CROSS JOIN LATERAL unnest(e.enquiry_assign_to_person) a(n)
    JOIN people p ON p.person = upper(btrim(a.n, E' \r\n\t'))
   WHERE NOT EXISTS (SELECT 1 FROM lto_enquiry_tracker t WHERE t.enquiry_id = e.id AND btrim(t.is_order_received_status) <> '')
),
per_person AS (
  SELECT h.person, h.id, bool_or(is_today) AS is_today, bool_or(is_open) AS is_open FROM hits h GROUP BY 1, 2
  UNION ALL
  SELECT '', h.id, bool_or(is_today), bool_or(is_open) FROM hits h GROUP BY h.id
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
       count(*) FILTER (WHERE is_open), coalesce(sum(q.value) FILTER (WHERE is_open), 0)
  FROM per_person r LEFT JOIN quoted q USING (id)
 GROUP BY r.person ORDER BY r.person;
$$;
GRANT EXECUTE ON FUNCTION public.lto_dashboard_field_sales(text[]) TO anon, authenticated, service_role;

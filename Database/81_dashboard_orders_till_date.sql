-- Year / Month / Week till Date cards on top of the SC dashboard: orders received and their value without tax, one row per SC.
--   p_sc  NULL = everyone, else only these SC names.
-- By the IST day the order was received (tracker created_at is UTC without a zone), whenever the enquiry was made:
--   ytd = financial year (1 April) till the end of last month, mtd = 1st of this month till yesterday,
--   wtd = Monday till now. So ytd is 0 in April and mtd is 0 on the 1st; the user wants it this way.
-- Value = that of the record's last make-quotation row, as in lto_dashboard_sc_metrics.
BEGIN;
CREATE OR REPLACE FUNCTION public.lto_dashboard_orders_till_date(p_sc text[] DEFAULT NULL)
RETURNS TABLE (sc text, ytd_count bigint, ytd_value numeric, mtd_count bigint, mtd_value numeric, wtd_count bigint, wtd_value numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
WITH d AS (
  SELECT t - interval '330 minutes' AS day_ts,
         date_trunc('week', t) - interval '330 minutes' AS week_ts,
         date_trunc('month', t) - interval '330 minutes' AS month_ts,
         date_trunc('year', t - interval '3 months') + interval '3 months' - interval '330 minutes' AS year_ts
    FROM (SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AS t) x
),
tracker AS (
  SELECT enquiry_id AS rid, id, created_at, current_stage, lower(btrim(is_order_received_status)) AS decision, quotation_value_without_tax AS val
    FROM lto_enquiry_tracker WHERE enquiry_id IS NOT NULL
  UNION ALL
  SELECT lead_id, id, created_at, current_stage, lower(btrim(is_order_received_status)), quotation_value_without_tax
    FROM lto_enquiry_tracker_for_leads WHERE lead_id IS NOT NULL
),
-- One pass per record; joining the tracker to itself here took 30 s.
-- The last yes/no of a record decides, so an order later marked "no" is out.
records AS (
  SELECT rid,
         (array_agg(decision ORDER BY created_at DESC, (current_stage = 'order-status') DESC, id) FILTER (WHERE decision <> ''))[1] AS decision,
         (array_agg(created_at ORDER BY created_at DESC, (current_stage = 'order-status') DESC, id) FILTER (WHERE decision <> ''))[1] AS at,
         (array_agg(val ORDER BY created_at DESC, id) FILTER (WHERE current_stage = 'make-quotation'))[1] AS val
    FROM tracker GROUP BY rid
),
received AS (
  SELECT x.rid, x.at, x.val FROM records x CROSS JOIN d
   WHERE x.decision = 'yes' AND x.at >= least(d.year_ts, d.week_ts) -- in early April the week can start in March
),
orders AS (
  SELECT CASE WHEN e.id IS NOT NULL THEN e.sales_coordinator_name ELSE coalesce(c.sc_name, l.sc_name) END AS sc, r.val,
         r.at >= d.year_ts AND r.at < d.month_ts AS ytd, r.at >= d.month_ts AND r.at < d.day_ts AS mtd, r.at >= d.week_ts AS wtd
    FROM received r CROSS JOIN d
    LEFT JOIN lto_enquiries e ON e.id = r.rid
    LEFT JOIN lto_leads l ON l.id = r.rid
    LEFT JOIN LATERAL (SELECT sc_name FROM lto_call_tracker_for_leads WHERE lead_id = l.id ORDER BY created_at DESC, id LIMIT 1) c ON true
   WHERE e.id IS NOT NULL OR l.id IS NOT NULL
)
SELECT coalesce(upper(btrim(o.sc)), ''),
       count(*) FILTER (WHERE ytd), coalesce(sum(val) FILTER (WHERE ytd), 0),
       count(*) FILTER (WHERE mtd), coalesce(sum(val) FILTER (WHERE mtd), 0),
       count(*) FILTER (WHERE wtd), coalesce(sum(val) FILTER (WHERE wtd), 0)
  FROM orders o
 WHERE p_sc IS NULL OR upper(btrim(o.sc)) IN (SELECT upper(btrim(x)) FROM unnest(p_sc) x)
 GROUP BY 1 ORDER BY 1;
$$;
GRANT EXECUTE ON FUNCTION public.lto_dashboard_orders_till_date(text[]) TO anon, authenticated, service_role;
COMMIT;

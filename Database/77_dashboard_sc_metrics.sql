-- Dashboard metric cards, one row per SC, so the same call gives the total and the HOD/admin breakup.
--   p_sc     NULL = everyone, else only these SC names.
--   p_from/p_to  IST dates for lost / received only; the follow-up cards are always "today", the pipeline is "now".
-- pipeline_* = every open record of the Enquiry Tracker's Pending tab, quoted or not; value = items (without freight
-- and tax) of the last make-quotation row's quotation number, or the value typed there when that number has no items.
-- recent_* / older_* split the pipeline by the IST day the enquiry or lead was created: within the last 60 days or before.
-- month_* = 1st of this month till today, prev_* = the same days of last month (31 Mar compares with 1-28 Feb).
-- moved = the lead got its first "enquiry received = yes", which is what puts it in the Enquiry Tracker.
-- For each follow-up card: *_pending = still to do now, *_done = was due when the day started (or was
-- never called) and got handled today. Target Y = pending + done, so it does not shrink as work is done.
-- created_at in these tables is UTC without a zone; +5:30 gives the IST day.
-- lets the pipeline value look up one quotation's items; CONCURRENTLY (so quotations can still be saved) needs no transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_make_quotation_items_quote_no_trim ON public.lto_make_quotation_items (btrim(quotation_no));
BEGIN;
-- the output columns changed, which CREATE OR REPLACE cannot do
DROP FUNCTION IF EXISTS public.lto_dashboard_sc_metrics(text[], date, date);
CREATE FUNCTION public.lto_dashboard_sc_metrics(p_sc text[], p_from date, p_to date)
RETURNS TABLE (
  sc text,
  lead_today_pending bigint, lead_today_done bigint,
  lead_overdue_pending bigint, lead_overdue_done bigint,
  lead_new_pending bigint, lead_new_done bigint,
  enq_today_pending bigint, enq_today_done bigint,
  enq_overdue_pending bigint, enq_overdue_done bigint,
  enq_new_pending bigint, enq_new_done bigint,
  lost_count bigint, lost_value numeric,
  received_count bigint, received_value numeric,
  pipeline_count bigint, pipeline_value numeric,
  recent_count bigint, recent_value numeric, older_count bigint, older_value numeric,
  month_leads bigint, prev_leads bigint, month_moved bigint, prev_moved bigint,
  month_received_count bigint, prev_received_count bigint,
  month_received_value numeric, prev_received_value numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
WITH d AS (
  SELECT t AS today, t::timestamp - interval '330 minutes' AS day_start,
         p_from::timestamp - interval '330 minutes' AS from_ts,
         (p_to + 1)::timestamp - interval '330 minutes' AS to_ts,
         date_trunc('month', t) - interval '330 minutes' AS month_ts,
         date_trunc('month', t) - interval '1 month 330 minutes' AS prev_ts,
         (t - interval '1 month')::date + 1 - interval '330 minutes' AS prev_end
    FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS t) x
),
-- ---- leads (Call Tracker) ----
calls AS (
  SELECT c.lead_id, c.sc_name, c.next_call_date, c.created_at, lower(c.enquiry_received_status) = 'yes' AS yes, c.created_at >= d.day_start AS is_today,
         lower(coalesce(c.enquiry_received_status, '')) NOT IN ('yes', 'not-interested') AS open,
         row_number() OVER (PARTITION BY c.lead_id ORDER BY c.created_at DESC, c.id) AS rn,
         row_number() OVER (PARTITION BY c.lead_id, c.created_at >= d.day_start ORDER BY c.created_at DESC, c.id) AS rn_day
    FROM lto_call_tracker_for_leads c CROSS JOIN d
),
call_state AS (
  SELECT lead_id,
         max(sc_name) FILTER (WHERE rn = 1) AS sc_name,
         min(created_at) FILTER (WHERE yes) AS moved_at,
         bool_or(is_today) AS touched,
         bool_or(NOT is_today) AS had_before,
         -- a pending record without a date would otherwise be on no card, so it counts as overdue
         max(CASE WHEN NOT open THEN NULL WHEN next_call_date = d.today THEN 'today'
                  WHEN next_call_date > d.today THEN NULL ELSE 'overdue' END) FILTER (WHERE rn = 1) AS due_now,
         max(CASE WHEN NOT open THEN NULL WHEN next_call_date = d.today THEN 'today'
                  WHEN next_call_date > d.today THEN NULL ELSE 'overdue' END) FILTER (WHERE rn_day = 1 AND NOT is_today) AS due_before
    FROM calls CROSS JOIN d GROUP BY lead_id
),
lead_rows AS (
  SELECT coalesce(s.sc_name, l.sc_name) AS sc, s.due_now, s.due_before,
         coalesce(s.touched, false) AS touched, coalesce(s.had_before, false) AS had_before,
         s.lead_id IS NULL AS never_called,
         CASE WHEN l.created_at >= d.month_ts THEN 'month' WHEN l.created_at >= d.prev_ts AND l.created_at < d.prev_end THEN 'prev' END AS made_in,
         CASE WHEN s.moved_at >= d.month_ts THEN 'month' WHEN s.moved_at >= d.prev_ts AND s.moved_at < d.prev_end THEN 'prev' END AS moved_in
    FROM lto_leads l CROSS JOIN d LEFT JOIN call_state s ON s.lead_id = l.id
   WHERE s.lead_id IS NOT NULL OR l.planned_at IS NOT NULL
),
-- ---- enquiries + leads (Enquiry Tracker) ----
tracker AS (
  SELECT enquiry_id AS rid, id, created_at, current_stage, next_call_date,
         nullif(lower(btrim(is_order_received_status)), '') AS decision, quotation_value_without_tax AS val, btrim(quotation_number) AS quote_no
    FROM lto_enquiry_tracker WHERE enquiry_id IS NOT NULL
  UNION ALL
  SELECT lead_id, id, created_at, current_stage, next_call_date,
         nullif(lower(btrim(is_order_received_status)), ''), quotation_value_without_tax, btrim(quotation_number)
    FROM lto_enquiry_tracker_for_leads WHERE lead_id IS NOT NULL
),
-- Only the records a card can use: still open, or touched since the 1st of last month (or p_from, if earlier).
-- Everything else was closed before that; skipping it is what keeps this fast.
wanted AS (
  SELECT t.rid FROM tracker t CROSS JOIN d GROUP BY t.rid, d.prev_ts, d.from_ts
  HAVING bool_and(t.decision IS NULL) OR max(t.created_at) >= least(d.prev_ts, coalesce(d.from_ts, '-infinity'))
),
stages AS (
  SELECT t.*, t.created_at >= d.day_start AS is_today,
         -- imported rows of one record share a timestamp; then the later stage is the newer one
         row_number() OVER w AS rn,
         row_number() OVER (PARTITION BY t.rid, t.created_at >= d.day_start
                            ORDER BY t.created_at DESC, r.rank DESC, t.id) AS rn_day
    FROM tracker t JOIN wanted USING (rid) CROSS JOIN d
    CROSS JOIN LATERAL (SELECT CASE t.current_stage WHEN 'order-status' THEN 3 WHEN 'order-expected' THEN 2
                                                    WHEN 'make-quotation' THEN 1 ELSE 0 END AS rank) r
  WINDOW w AS (PARTITION BY t.rid ORDER BY t.created_at DESC, r.rank DESC, t.id)
),
stage_state AS (
  SELECT rid,
         bool_or(is_today) AS touched,
         bool_or(NOT is_today) AS had_before,
         bool_or(decision IS NOT NULL) AS closed,
         coalesce(bool_or(decision IS NOT NULL) FILTER (WHERE NOT is_today), false) AS closed_before,
         max(current_stage) FILTER (WHERE rn = 1) AS stage_now,
         bool_or(current_stage = 'make-quotation') AS quoted,
         bool_or(current_stage IN ('order-expected', 'order-status')) AS followed,
         coalesce(bool_or(current_stage IN ('order-expected', 'order-status')) FILTER (WHERE NOT is_today), false) AS followed_before,
         max(current_stage) FILTER (WHERE rn_day = 1 AND NOT is_today) AS stage_before,
         -- the last date anyone entered: a new quotation after a follow-up has none, and that record must stay on a card
         (array_agg(next_call_date ORDER BY rn) FILTER (WHERE next_call_date IS NOT NULL))[1] AS date_now,
         (array_agg(next_call_date ORDER BY rn) FILTER (WHERE next_call_date IS NOT NULL AND NOT is_today))[1] AS date_before,
         (array_agg(decision ORDER BY rn) FILTER (WHERE decision IS NOT NULL))[1] AS decision,
         (array_agg(created_at ORDER BY rn) FILTER (WHERE decision IS NOT NULL))[1] AS decided_at,
         (array_agg(val ORDER BY rn) FILTER (WHERE current_stage = 'make-quotation'))[1] AS quote_value,
         (array_agg(quote_no ORDER BY rn) FILTER (WHERE current_stage = 'make-quotation'))[1] AS quote_no
    FROM stages CROSS JOIN d GROUP BY rid
),
enq_rows AS (
  SELECT CASE WHEN e.id IS NOT NULL THEN e.sales_coordinator_name ELSE coalesce(cs.sc_name, l.sc_name) END AS sc,
         -- an enquiry (not a lead) counts as "not called" even before its first tracker entry
         s.touched, s.quoted OR (e.id IS NOT NULL AND NOT s.had_before) AS quoted, s.followed, s.followed_before, s.decision, s.quote_value,
         s.stage_now = 'make-quotation' AND NOT s.closed AS waiting,
         -- same rule as follow_up_due of enquiry_pending_view (82): change both together
         CASE WHEN s.closed OR (NOT s.followed AND s.stage_now = 'make-quotation') OR s.date_now > d.today THEN NULL
              WHEN s.date_now = d.today THEN 'today' ELSE 'overdue' END AS due_now,
         CASE WHEN s.closed_before OR NOT s.had_before OR (NOT s.followed_before AND s.stage_before = 'make-quotation') OR s.date_before > d.today THEN NULL
              WHEN s.date_before = d.today THEN 'today' ELSE 'overdue' END AS due_before,
         (d.from_ts IS NULL OR s.decided_at >= d.from_ts) AND (d.to_ts IS NULL OR s.decided_at < d.to_ts) AS in_range,
         CASE WHEN s.decision <> 'yes' THEN NULL WHEN s.decided_at >= d.month_ts THEN 'month'
              WHEN s.decided_at >= d.prev_ts AND s.decided_at < d.prev_end THEN 'prev' END AS received_in,
         NOT s.closed AS open, coalesce(q.total, s.quote_value) AS open_value,
         coalesce(e.created_at, l.created_at) >= d.day_start - interval '60 days' AS recent
    FROM stage_state s CROSS JOIN d
    LEFT JOIN lto_enquiries e ON e.id = s.rid
    LEFT JOIN lto_leads l ON l.id = s.rid
    LEFT JOIN call_state cs ON cs.lead_id = l.id
    LEFT JOIN LATERAL (SELECT sum(i.amount) AS total FROM lto_make_quotation_items i
                        WHERE NOT s.closed AND btrim(i.quotation_no) = s.quote_no AND i.is_freight IS NOT TRUE) q ON true
   WHERE e.id IS NOT NULL OR l.id IS NOT NULL
  UNION ALL
  SELECT e.sales_coordinator_name, false, false, false, false, NULL, NULL, true, NULL, NULL, false, NULL, true, NULL,
         e.created_at >= d.day_start - interval '60 days'
    FROM lto_enquiries e CROSS JOIN d WHERE NOT EXISTS (SELECT 1 FROM lto_enquiry_tracker t WHERE t.enquiry_id = e.id)
  UNION ALL
  -- a lead that moved to the Enquiry Tracker and has no entry there yet
  SELECT c.sc_name, false, false, false, false, NULL, NULL, true, NULL, NULL, false, NULL, true, NULL,
         l.created_at >= d.day_start - interval '60 days'
    FROM lto_leads l CROSS JOIN d
    CROSS JOIN LATERAL (SELECT c.sc_name FROM lto_call_tracker_for_leads c
                         WHERE c.lead_id = l.id AND c.planned_at IS NOT NULL ORDER BY c.created_at DESC LIMIT 1) c
   WHERE NOT EXISTS (SELECT 1 FROM lto_enquiry_tracker_for_leads t WHERE t.lead_id = l.id)
),
flags AS (
  SELECT sc, due_now = 'today' AS a, touched AND due_before = 'today' AND due_now IS DISTINCT FROM 'today' AS b,
         due_now = 'overdue' AS c, touched AND due_before = 'overdue' AND due_now IS DISTINCT FROM 'overdue' AS e,
         never_called AS f, touched AND NOT had_before AS g,
         false AS h, false AS i, false AS j, false AS k, false AS l, false AS m,
         false AS lost, false AS received, NULL::numeric AS val,
         false AS open, NULL::numeric AS open_value, false AS recent, made_in, moved_in, NULL AS received_in
    FROM lead_rows
  UNION ALL
  SELECT sc, false, false, false, false, false, false,
         due_now = 'today', touched AND due_before = 'today' AND due_now IS DISTINCT FROM 'today',
         due_now = 'overdue', touched AND due_before = 'overdue' AND due_now IS DISTINCT FROM 'overdue',
         waiting AND NOT followed, quoted AND followed AND touched AND NOT followed_before,
         decision = 'no' AND in_range, decision = 'yes' AND in_range, quote_value, open, open_value, recent, NULL, NULL, received_in
    FROM enq_rows
)
SELECT coalesce(upper(btrim(f.sc)), '') AS sc,
       count(*) FILTER (WHERE a), count(*) FILTER (WHERE b), count(*) FILTER (WHERE c), count(*) FILTER (WHERE e),
       count(*) FILTER (WHERE f.f), count(*) FILTER (WHERE g), count(*) FILTER (WHERE h), count(*) FILTER (WHERE i),
       count(*) FILTER (WHERE j), count(*) FILTER (WHERE k), count(*) FILTER (WHERE f.l), count(*) FILTER (WHERE m),
       count(*) FILTER (WHERE lost), coalesce(sum(val) FILTER (WHERE lost), 0),
       count(*) FILTER (WHERE received), coalesce(sum(val) FILTER (WHERE received), 0),
       count(*) FILTER (WHERE f.open), coalesce(sum(open_value) FILTER (WHERE f.open), 0),
       count(*) FILTER (WHERE f.open AND recent), coalesce(sum(open_value) FILTER (WHERE f.open AND recent), 0),
       count(*) FILTER (WHERE f.open AND recent IS NOT TRUE), coalesce(sum(open_value) FILTER (WHERE f.open AND recent IS NOT TRUE), 0),
       count(*) FILTER (WHERE made_in = 'month'), count(*) FILTER (WHERE made_in = 'prev'),
       count(*) FILTER (WHERE moved_in = 'month'), count(*) FILTER (WHERE moved_in = 'prev'),
       count(*) FILTER (WHERE received_in = 'month'), count(*) FILTER (WHERE received_in = 'prev'),
       coalesce(sum(val) FILTER (WHERE received_in = 'month'), 0), coalesce(sum(val) FILTER (WHERE received_in = 'prev'), 0)
  FROM flags f
 WHERE (p_sc IS NULL OR upper(btrim(f.sc)) IN (SELECT upper(btrim(x)) FROM unnest(p_sc) x))
 GROUP BY 1
HAVING bool_or(a OR b OR c OR e OR f.f OR g OR h OR i OR j OR k OR f.l OR m OR lost OR received OR f.open
               OR coalesce(made_in, moved_in, received_in) IS NOT NULL)
 ORDER BY 1;
$$;
GRANT EXECUTE ON FUNCTION public.lto_dashboard_sc_metrics(text[], date, date) TO anon, authenticated, service_role;
COMMIT;

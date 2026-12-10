-- 64: one-call sidebar badge counts (Call Tracker pending / Enquiry Tracker pending).
-- Replaces ~45 paged browser requests in Sidebar.jsx with a single SQL count.
-- p_sc_names NULL = admin (all rows); otherwise only rows whose sc_name is in the list
-- (an empty array matches nothing, same as the old .in("sc_name", [])).
CREATE INDEX IF NOT EXISTS idx_enquiry_tracker_enquiry_id ON public.lto_enquiry_tracker (enquiry_id);
CREATE INDEX IF NOT EXISTS idx_enquiry_tracker_for_leads_lead_id ON public.lto_enquiry_tracker_for_leads (lead_id);

CREATE OR REPLACE FUNCTION public.lto_sidebar_counts(p_sc_names text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH trk AS (
    SELECT lead_id, enquiry_received_status, created_at
    FROM lto_call_tracker_for_leads
    WHERE lead_id IS NOT NULL AND (p_sc_names IS NULL OR sc_name = ANY (p_sc_names))
  ),
  latest AS (
    SELECT DISTINCT ON (lead_id) lead_id, enquiry_received_status
    FROM trk ORDER BY lead_id, created_at DESC
  ),
  g1 AS (
    SELECT count(*) AS n FROM lto_leads l
    WHERE l.planned_at IS NOT NULL AND (p_sc_names IS NULL OR l.sc_name = ANY (p_sc_names))
      AND NOT EXISTS (SELECT 1 FROM latest x WHERE x.lead_id = l.id)
  ),
  g2 AS (
    -- same rule as call_tracker_pending_view ("existing" group): latest status not yes / not-interested

    SELECT count(*) AS n FROM latest WHERE lower(coalesce(enquiry_received_status, '')) NOT IN ('yes', 'not-interested')
  ),
  closed_leads AS (
    SELECT DISTINCT lead_id FROM lto_enquiry_tracker_for_leads
    WHERE lead_id IS NOT NULL AND is_order_received_status IS NOT NULL AND is_order_received_status <> ''
  ),
  pend_leads AS (
    SELECT count(DISTINCT t.lead_id) AS n FROM lto_call_tracker_for_leads t
    WHERE t.planned_at IS NOT NULL AND t.lead_id IS NOT NULL
      AND (p_sc_names IS NULL OR t.sc_name = ANY (p_sc_names))
      AND NOT EXISTS (SELECT 1 FROM closed_leads c WHERE c.lead_id = t.lead_id)
  ),
  pend_direct AS (
    SELECT count(*) AS n FROM lto_enquiries e
    WHERE e.planned_at IS NOT NULL AND p_sc_names IS NULL  -- lto_enquiries has no sc_name: the old client code errored for non-admins and counted 0, kept as is
      AND NOT EXISTS (SELECT 1 FROM lto_enquiry_tracker t WHERE t.enquiry_id = e.id
                      AND t.is_order_received_status IS NOT NULL AND t.is_order_received_status <> '')
  )
  SELECT jsonb_build_object(
    'call_tracker', (SELECT n FROM g1) + (SELECT n FROM g2),
    'enquiry_tracker', (SELECT n FROM pend_leads) + (SELECT n FROM pend_direct)
  );
$$;
GRANT EXECUTE ON FUNCTION public.lto_sidebar_counts(text[]) TO anon, authenticated;

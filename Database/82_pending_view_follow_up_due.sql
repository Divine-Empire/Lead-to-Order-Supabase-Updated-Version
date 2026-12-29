-- enquiry_pending_view: which follow-up card of the dashboard each open record is on, so that a click on a card's
-- number can open exactly those rows, and one more sort key for its "latest" tracker row.
--   follow_up_due (new last column; the values are those of the Enquiry Tracker's date filter):
--     first-call-pending = no Order Expected / Order Status entry yet
--     today / overdue / upcoming = by the last next call date anyone entered; a record without one is overdue
--   Same rule as enq_*_pending of lto_dashboard_sc_metrics (77): change both together.
-- Imported entries of one record share a timestamp; the later stage is now the latest one, as in 77 (22 records showed
-- "make-quotation" although their Order Expected entry was there).
BEGIN;

-- Replace exactly one occurrence, or fail loudly (also on a second run).
CREATE FUNCTION pg_temp.patch(def text, old text, new text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  n := (length(def) - length(replace(def, old, ''))) / length(old);
  IF n <> 1 THEN
    RAISE EXCEPTION 'view patch: expected exactly 1 occurrence of "%", found %', old, n;
  END IF;
  RETURN replace(def, old, new);
END
$$;

DO $do$
DECLARE
  def text := regexp_replace(pg_get_viewdef('public.enquiry_pending_view'::regclass, true), '\s+', ' ', 'g');
  half text[];
  stage_rank text := $$array_position(ARRAY['make-quotation', 'order-expected', 'order-status'], t.current_stage)$$;
  due text := $$, CASE
    WHEN f.followed IS NOT TRUE AND COALESCE(latest.current_stage, 'make-quotation') = 'make-quotation' THEN 'first-call-pending'
    WHEN f.next_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'upcoming'
    WHEN f.next_date = (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'today'
    ELSE 'overdue' END AS follow_up_due FROM $$;
  follow_ups text := $$ON true LEFT JOIN LATERAL (
    SELECT bool_or(t.current_stage IN ('order-expected', 'order-status')) AS followed,
           (array_agg(t.next_call_date ORDER BY t.created_at DESC, %s DESC NULLS LAST, t.id) FILTER (WHERE t.next_call_date IS NOT NULL))[1] AS next_date
      FROM %s) f ON true$$;
BEGIN
  half := string_to_array(def, ' UNION ALL ');
  IF cardinality(half) <> 2 THEN RAISE EXCEPTION 'expected a leads half and an enquiries half'; END IF;

  half[1] := pg_temp.patch(half[1], 'latest.acceptance_file_upload FROM ', 'latest.acceptance_file_upload' || due);
  half[2] := pg_temp.patch(half[2], 'latest.acceptance_file_upload FROM ', 'latest.acceptance_file_upload' || due);
  half[1] := pg_temp.patch(half[1], 'ON true', format(follow_ups, stage_rank, 'lto_enquiry_tracker_for_leads t WHERE t.lead_id = ct.lead_id'));
  half[2] := pg_temp.patch(half[2], 'ON true', format(follow_ups, stage_rank, 'lto_enquiry_tracker t WHERE t.enquiry_id = e.id'));
  half[1] := pg_temp.patch(half[1], 'ORDER BY t.created_at DESC LIMIT 1', 'ORDER BY t.created_at DESC, ' || stage_rank || ' DESC NULLS LAST, t.id LIMIT 1');
  half[2] := pg_temp.patch(half[2], 'ORDER BY t.created_at DESC LIMIT 1', 'ORDER BY t.created_at DESC, ' || stage_rank || ' DESC NULLS LAST, t.id LIMIT 1');

  EXECUTE 'CREATE OR REPLACE VIEW public.enquiry_pending_view AS ' || half[1] || ' UNION ALL ' || half[2];
END
$do$;

COMMIT;

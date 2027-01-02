-- vw_enquiry_master: also one row per lead received as an enquiry in the Call Tracker (enquiry_received_status = yes).
-- Such a lead keeps its LD- number and its follow-ups are in lto_enquiry_tracker_for_leads, so the view never saw it.
-- Existing columns keep their names, order and values; new last column source_type = enquiry / lead.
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
  def text := regexp_replace(pg_get_viewdef('public.vw_enquiry_master'::regclass, true), '\s+', ' ', 'g');
  tracker_cols text;
BEGIN
  -- Every tracker column that both tables have.
  SELECT string_agg(quote_ident(a.column_name), ', ' ORDER BY a.ordinal_position) INTO tracker_cols
    FROM information_schema.columns a
    JOIN information_schema.columns b ON b.table_schema = a.table_schema AND b.column_name = a.column_name
     AND b.table_name = 'lto_enquiry_tracker_for_leads'
   WHERE a.table_schema = 'public' AND a.table_name = 'lto_enquiry_tracker';

  def := pg_temp.patch(def, 'FROM lto_enquiry_items ', 'FROM src_items lto_enquiry_items ');
  def := pg_temp.patch(def, 'FROM lto_enquiry_tracker ', 'FROM src_tracker lto_enquiry_tracker ');
  def := pg_temp.patch(def, 'lto_enquiries e ', 'src_enquiries e ');
  def := pg_temp.patch(def, 'cm.gst_number AS consignee_gst_number FROM ', 'cm.gst_number AS consignee_gst_number, e.source_type FROM ');
  def := pg_temp.patch(def, 'WITH items_agg AS (', format($src$WITH src_items AS (
      SELECT enquiry_id, item_name, quantity, created_at FROM lto_enquiry_items
      UNION ALL
      SELECT lead_id, item_name, quantity, created_at FROM lto_lead_items
    ), src_tracker AS (
      SELECT enquiry_id, %1$s FROM lto_enquiry_tracker
      UNION ALL
      SELECT lead_id, %1$s FROM lto_enquiry_tracker_for_leads
    ), src_enquiries AS (
      SELECT id, enquiry_no, enquiry_date, created_at, planned_at, lead_source, company_name, phone_number, email, location,
             shipping_address, gst_number, enquiry_for_state, nob, sales_type, enquiry_approach, sales_person_name,
             enquiry_receiver_name, enquiry_assign_to_person, sales_coordinator_name, approved_by, enquiry_status, crm_name,
             'enquiry'::text AS source_type
        FROM lto_enquiries
      UNION ALL
      SELECT l.id, l.lead_no, c.enquiry_received_date, c.created_at, c.planned_at, l.lead_source, l.company_name, l.phone_number,
             l.email_address, l.location, l.address, l.gst_number, c.enquiry_for_state, NULLIF(l.nob, ''),
             COALESCE(NULLIF(l.sales_type, ''), c.enquiry_type), c.enquiry_approach, l.person_name, l.lead_receiver_name,
             c.enquiry_assign_to_person, COALESCE(NULLIF(l.sc_name, ''), c.sc_name), l.approved_by, NULL, l.crm_name, 'lead'
        FROM lto_leads l
        JOIN (SELECT DISTINCT ON (lead_id) * FROM lto_call_tracker_for_leads
               WHERE lower(enquiry_received_status) = 'yes' ORDER BY lead_id, created_at DESC, id) c ON c.lead_id = l.id
    ), items_agg AS ($src$, tracker_cols));

  EXECUTE 'CREATE OR REPLACE VIEW public.vw_enquiry_master AS ' || def;
END
$do$;

COMMIT;

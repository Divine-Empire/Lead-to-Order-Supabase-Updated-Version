-- 63: lto_client_master.category ('sales' | 'service'), default 'sales'.
-- Filled by the insert payload (not a form field); every existing row becomes 'sales'.
-- Shown in Client Master next to Status, with a filter in the Filters popover.
ALTER TABLE public.lto_client_master
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'sales';
ALTER TABLE public.lto_client_master
  DROP CONSTRAINT IF EXISTS lto_client_master_category_check;
ALTER TABLE public.lto_client_master
  ADD CONSTRAINT lto_client_master_category_check CHECK (category IN ('sales', 'service'));

-- Read view: same definition as 58_*.sql with cm.category appended LAST
-- (CREATE OR REPLACE VIEW only allows new columns at the end; vw_enquiry_master depends on it).
CREATE OR REPLACE VIEW public.lto_client_master_with_status AS
SELECT cm.uuid, cm.created_at, cm.company_name, pc.person_name AS client_name, pc.mobile AS client_mobile_number,
       cm.state, cm.billing_address, cm.gst_number, cm.company_group_name, cm.sc_name, cm.crm_name, cm.state_code,
       cm.credit_days, cm.credit_limit, cm.updated_at, cm.client_code, cm."isRelevant", cm.sales_type, cm.already_in_tracker,
       (oe.has_open IS NOT NULL OR ol.has_open IS NOT NULL) AS has_open_work,
       (EXISTS (SELECT 1 FROM lto_enquiries e2 WHERE lower(e2.company_name) = lower(cm.company_name))
        OR EXISTS (SELECT 1 FROM lto_leads l2 WHERE lower(l2.company_name) = lower(cm.company_name))) AS has_any_work,
       cm.service_crm_name, cm.client_type, cm.total_orders,
       cm.category
FROM lto_client_master cm
LEFT JOIN LATERAL (SELECT c.person_name, c.mobile FROM lto_client_contacts c WHERE c.client_id = cm.uuid
                   ORDER BY c.is_primary DESC, c.created_at LIMIT 1) pc ON true
LEFT JOIN LATERAL (SELECT true AS has_open FROM lto_enquiries e
                   WHERE lower(e.company_name) = lower(cm.company_name) AND e.planned_at IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM lto_enquiry_tracker t WHERE t.enquiry_id = e.id
                                     AND t.is_order_received_status = ANY (ARRAY['yes','no'])) LIMIT 1) oe ON true
LEFT JOIN LATERAL (SELECT true AS has_open FROM lto_leads l
                   JOIN lto_call_tracker_for_leads ct ON ct.lead_id = l.id AND ct.planned_at IS NOT NULL
                   WHERE lower(l.company_name) = lower(cm.company_name)
                     AND NOT EXISTS (SELECT 1 FROM lto_enquiry_tracker_for_leads t2 WHERE t2.lead_id = l.id
                                     AND t2.is_order_received_status = ANY (ARRAY['yes','no'])) LIMIT 1) ol ON true;

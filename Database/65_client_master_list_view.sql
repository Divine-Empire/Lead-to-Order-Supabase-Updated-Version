-- 65: slim read views for the Client Master page.
-- lto_client_master_with_status computes has_open_work / has_any_work (lateral joins +
-- scans of enquiries and leads) for every row, but Client Master never reads them.
-- lto_client_master_list = same columns minus those two  (~150 ms -> a few ms per 250 rows).
-- lto_client_group_names = distinct company groups for the Add/Edit dropdown (1 request, not 4).
CREATE OR REPLACE VIEW public.lto_client_master_list AS
SELECT cm.uuid, cm.created_at, cm.company_name, pc.person_name AS client_name, pc.mobile AS client_mobile_number,
       cm.state, cm.billing_address, cm.gst_number, cm.company_group_name, cm.sc_name, cm.crm_name, cm.state_code,
       cm.credit_days, cm.credit_limit, cm.updated_at, cm.client_code, cm."isRelevant", cm.sales_type,
       cm.already_in_tracker, cm.service_crm_name, cm.client_type, cm.total_orders, cm.category
FROM public.lto_client_master cm
LEFT JOIN LATERAL (SELECT c.person_name, c.mobile FROM public.lto_client_contacts c
                   WHERE c.client_id = cm.uuid ORDER BY c.is_primary DESC, c.created_at LIMIT 1) pc ON true;

CREATE OR REPLACE VIEW public.lto_client_group_names AS
SELECT DISTINCT btrim(company_group_name) AS company_group_name
FROM public.lto_client_master
WHERE company_group_name IS NOT NULL AND btrim(company_group_name) <> '';

GRANT SELECT ON public.lto_client_master_list, public.lto_client_group_names TO anon, authenticated;

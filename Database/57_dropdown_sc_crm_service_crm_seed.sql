-- Seeds lto_dropdown categories sc_name / crm_name / service_crm_name so the
-- Client Master SC, CRM and Service CRM dropdowns (managed from Master >
-- Dropdowns) start with the names already in use. Idempotent.
INSERT INTO lto_dropdown (category, value)
SELECT 'sc_name', v FROM (
  SELECT DISTINCT btrim(sc_name) v FROM lto_client_master WHERE coalesce(btrim(sc_name),'')<>''
  UNION SELECT DISTINCT btrim(sc_name) FROM lto_sc_distribution WHERE coalesce(btrim(sc_name),'')<>''
) x
WHERE NOT EXISTS (SELECT 1 FROM lto_dropdown d WHERE d.category='sc_name' AND lower(btrim(d.value))=lower(x.v));

INSERT INTO lto_dropdown (category, value)
SELECT 'crm_name', v FROM (
  SELECT DISTINCT btrim(crm_name) v FROM lto_client_master WHERE coalesce(btrim(crm_name),'')<>''
  UNION SELECT DISTINCT btrim(n) FROM lto_crm_distribution, unnest(crm_names) n WHERE coalesce(btrim(n),'')<>''
) x
WHERE NOT EXISTS (SELECT 1 FROM lto_dropdown d WHERE d.category='crm_name' AND lower(btrim(d.value))=lower(x.v));

INSERT INTO lto_dropdown (category, value)
SELECT 'service_crm_name', v FROM (
  SELECT DISTINCT btrim(service_crm_name) v FROM lto_client_master WHERE coalesce(btrim(service_crm_name),'')<>''
) x
WHERE NOT EXISTS (SELECT 1 FROM lto_dropdown d WHERE d.category='service_crm_name' AND lower(btrim(d.value))=lower(x.v));

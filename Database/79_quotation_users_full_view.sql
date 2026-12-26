-- Dhaleshwar and Yogendra make quotations and watch the field sales numbers: they are normal users (not admin)
-- who see everyone's records. is_hod = whole-team dashboard, field sales logs and FOS enquiries;
-- alternate_access / fos_alternate_access = the names whose records the other pages show them.
-- shortcut: the name lists are a snapshot, add a new SC / field person here (or to login) when one joins.
BEGIN;
CREATE TEMP TABLE t_users ON COMMIT DROP AS
  SELECT id FROM public.login WHERE full_name IN ('DHALESHWAR KUMAR SAHU', 'YOGENDRA KUMAR');

CREATE TEMP TABLE t_field ON COMMIT DROP AS
  SELECT DISTINCT upper(btrim(n)) AS n FROM (
    SELECT value FROM public.lto_dropdown WHERE category IN ('fos_sales_person_name', 'report_person_fos')
    UNION ALL SELECT full_name FROM public.login WHERE job_role = 'field_sales') x(n);

UPDATE public.login SET
  job_role = NULL, is_hod = true, restricted_lead_sources = '{}',
  fos_alternate_access = ARRAY(SELECT n FROM t_field ORDER BY n),
  alternate_access = (SELECT string_agg(n, ', ' ORDER BY n) FROM (
    SELECT n FROM t_field
    UNION SELECT btrim(sc_name) FROM public.lto_leads WHERE btrim(sc_name) <> ''
    UNION SELECT btrim(sales_coordinator_name) FROM public.lto_enquiries WHERE btrim(sales_coordinator_name) <> ''
    UNION SELECT full_name FROM public.login WHERE job_role = 'sc') a)
 WHERE id IN (SELECT id FROM t_users);

UPDATE public.user_access SET role = 'user', updated_at = now()
 WHERE login_id IN (SELECT id FROM t_users)
   AND system_id = (SELECT id FROM public.app_catalog WHERE kind = 'system' AND key = 'lto');

-- Every normal page plus Client Master and Item-Master; the other master pages stay closed.
INSERT INTO public.user_grants (login_id, catalog_id)
SELECT u.id, c.id FROM t_users u CROSS JOIN public.app_catalog c
 WHERE c.kind = 'page' AND c.system = 'lto' AND c.is_active
   AND c.key IN ('dashboard', 'leads', 'call-tracker', 'enquiry-tracker', 'quotation', 'series-quotation',
                 'fos-enquiries', 'weekly-plan', 'field-sales-logs', 'report', 'master:client', 'master:items')
ON CONFLICT DO NOTHING;
COMMIT;

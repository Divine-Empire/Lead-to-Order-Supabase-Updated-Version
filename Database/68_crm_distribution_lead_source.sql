-- 68: CRM Distribution -- State-NOB tier replaced by Lead Source tier.
--   Priority 1: Group tier (unchanged).
--   Priority 2: Lead Source tier. Two rules, each with its OWN round-robin counter:
--     * lead_source_keys = {'MANIQUIP STORE'}  -> leads whose source is MANIQUIP STORE
--     * lead_source_keys = {}                  -> fallback: any other / blank source
-- Existing client CRMs are untouched; applies only to future order conversions.

alter table public.lto_crm_distribution
  add column if not exists lead_source_keys text[] not null default '{}';

create table if not exists public.bk_lto_crm_distribution_20261211 as
  select * from public.lto_crm_distribution;

do $$
declare r record;
begin
  select * into r from public.lto_crm_distribution where tier = 'StateNOB' order by created_at limit 1;
  if found and not exists (select 1 from public.lto_crm_distribution where tier = 'LeadSource') then
    insert into public.lto_crm_distribution (tier, crm_names, lead_source_keys, last_assigned_crm, last_assigned_ref)
    values ('LeadSource', r.crm_names, array['MANIQUIP STORE'], r.last_assigned_crm, r.last_assigned_ref),
           ('LeadSource', r.crm_names, '{}',                    r.last_assigned_crm, r.last_assigned_ref);
  end if;
  delete from public.lto_crm_distribution where tier = 'StateNOB';
end $$;

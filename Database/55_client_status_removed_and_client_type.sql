-- =====================================================================
-- 55_client_status_removed_and_client_type.sql
-- Run against the production DB (nfwtbrmqvsejwwvraanf).
--
-- (a) client_status removal (already applied 2026-12-08, recorded here):
--     dropped lto_client_master.client_status (+ CHECK), the 6 *_status
--     triggers/functions and lto_recompute_client_status(). Nothing in the
--     UI read it -- the Converted/Unconverted/Lost tabs use client_code +
--     the has_open_work/has_any_work view columns. Backup table:
--     bk_lto_client_master_status_20261208.
--
-- (b) client_type + total_orders, trigger-maintained:
--     total_orders = distinct enquiries/leads with an order-received 'yes'
--     client_type  = 'Existing' if client_code set OR total_orders >= 1
--                    'New'      if no order ever, and open work exists OR no
--                               lead/enquiry ever existed (manual add)
--                    'Lost'     if no order ever, had lead/enquiry, none open
--     "New customer" (Existing with exactly one order) = total_orders = 1.
--     Company matching is whitespace/case-normalised (some names carry \r\n).
-- =====================================================================
begin;

alter table public.lto_client_master
  add column if not exists client_type text,
  add column if not exists total_orders integer not null default 0;
alter table public.lto_client_master
  drop constraint if exists lto_client_master_client_type_check;
alter table public.lto_client_master
  add constraint lto_client_master_client_type_check check (client_type in ('New','Existing','Lost'));

create or replace function public.lto_norm_company(p text) returns text
language sql immutable as $$ select lower(btrim(regexp_replace(coalesce(p,''), '\s+', ' ', 'g'))) $$;

create or replace function public.lto_recompute_client_type(p_company_name text) returns void
language plpgsql as $$
declare
  k text := public.lto_norm_company(p_company_name);
  v_orders integer;
  v_open boolean;
  v_any boolean;
begin
  if k = '' then return; end if;

  select count(*) into v_orders from (
    select e.id from public.lto_enquiries e
      join public.lto_enquiry_tracker t on t.enquiry_id = e.id and t.is_order_received_status = 'yes'
     where public.lto_norm_company(e.company_name) = k
    union
    select l.id from public.lto_leads l
      join public.lto_enquiry_tracker_for_leads t on t.lead_id = l.id and t.is_order_received_status = 'yes'
     where public.lto_norm_company(l.company_name) = k
  ) o;

  select exists (
           select 1 from public.lto_enquiries e
            where public.lto_norm_company(e.company_name) = k and e.planned_at is not null
              and not exists (select 1 from public.lto_enquiry_tracker t
                               where t.enquiry_id = e.id and t.is_order_received_status in ('yes','no')))
      or exists (
           select 1 from public.lto_leads l
             join public.lto_call_tracker_for_leads ct on ct.lead_id = l.id and ct.planned_at is not null
            where public.lto_norm_company(l.company_name) = k
              and not exists (select 1 from public.lto_enquiry_tracker_for_leads t2
                               where t2.lead_id = l.id and t2.is_order_received_status in ('yes','no')))
    into v_open;

  select exists (select 1 from public.lto_enquiries e where public.lto_norm_company(e.company_name) = k)
      or exists (select 1 from public.lto_leads l where public.lto_norm_company(l.company_name) = k)
    into v_any;

  update public.lto_client_master cm
     set total_orders = v_orders,
         client_type  = case
           when (cm.client_code is not null and btrim(cm.client_code) <> '') or v_orders >= 1 then 'Existing'
           when v_open or not v_any then 'New'
           else 'Lost' end
   where public.lto_norm_company(cm.company_name) = k
     and (cm.total_orders is distinct from v_orders
          or cm.client_type is distinct from (case
               when (cm.client_code is not null and btrim(cm.client_code) <> '') or v_orders >= 1 then 'Existing'
               when v_open or not v_any then 'New'
               else 'Lost' end));
end $$;

-- Trigger functions (one per source table).
create or replace function public.lto_trg_client_type_master() returns trigger language plpgsql as $$
begin
  perform public.lto_recompute_client_type(new.company_name);
  return new;
end $$;

create or replace function public.lto_trg_client_type_by_company() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform public.lto_recompute_client_type(old.company_name);
    return old;
  end if;
  perform public.lto_recompute_client_type(new.company_name);
  if tg_op = 'UPDATE' and new.company_name is distinct from old.company_name then
    perform public.lto_recompute_client_type(old.company_name);
  end if;
  return new;
end $$;

create or replace function public.lto_trg_client_type_enquiry_child() returns trigger language plpgsql as $$
declare v_company text;
begin
  select company_name into v_company from public.lto_enquiries where id = coalesce(new.enquiry_id, old.enquiry_id);
  perform public.lto_recompute_client_type(v_company);
  return coalesce(new, old);
end $$;

create or replace function public.lto_trg_client_type_lead_child() returns trigger language plpgsql as $$
declare v_company text;
begin
  select company_name into v_company from public.lto_leads where id = coalesce(new.lead_id, old.lead_id);
  perform public.lto_recompute_client_type(v_company);
  return coalesce(new, old);
end $$;

drop trigger if exists trg_client_type_master on public.lto_client_master;
create trigger trg_client_type_master after insert or update of client_code, company_name
  on public.lto_client_master for each row execute function public.lto_trg_client_type_master();

drop trigger if exists trg_client_type_enquiries on public.lto_enquiries;
create trigger trg_client_type_enquiries after insert or delete or update of company_name, planned_at
  on public.lto_enquiries for each row execute function public.lto_trg_client_type_by_company();

drop trigger if exists trg_client_type_leads on public.lto_leads;
create trigger trg_client_type_leads after insert or delete or update of company_name
  on public.lto_leads for each row execute function public.lto_trg_client_type_by_company();

drop trigger if exists trg_client_type_enquiry_tracker on public.lto_enquiry_tracker;
create trigger trg_client_type_enquiry_tracker after insert or delete or update
  on public.lto_enquiry_tracker for each row execute function public.lto_trg_client_type_enquiry_child();

drop trigger if exists trg_client_type_call_tracker_leads on public.lto_call_tracker_for_leads;
create trigger trg_client_type_call_tracker_leads after insert or delete or update
  on public.lto_call_tracker_for_leads for each row execute function public.lto_trg_client_type_lead_child();

drop trigger if exists trg_client_type_enquiry_tracker_leads on public.lto_enquiry_tracker_for_leads;
create trigger trg_client_type_enquiry_tracker_leads after insert or delete or update
  on public.lto_enquiry_tracker_for_leads for each row execute function public.lto_trg_client_type_lead_child();

-- One-time backfill (set-based).
with orders as (
  select public.lto_norm_company(e.company_name) k, e.id oid from public.lto_enquiries e
    join public.lto_enquiry_tracker t on t.enquiry_id = e.id and t.is_order_received_status = 'yes'
  union
  select public.lto_norm_company(l.company_name), l.id from public.lto_leads l
    join public.lto_enquiry_tracker_for_leads t on t.lead_id = l.id and t.is_order_received_status = 'yes'
), oc as (select k, count(*)::int c from orders group by k),
open_work as (
  select public.lto_norm_company(e.company_name) k from public.lto_enquiries e
   where e.planned_at is not null
     and not exists (select 1 from public.lto_enquiry_tracker t where t.enquiry_id = e.id and t.is_order_received_status in ('yes','no'))
  union
  select public.lto_norm_company(l.company_name) from public.lto_leads l
    join public.lto_call_tracker_for_leads ct on ct.lead_id = l.id and ct.planned_at is not null
   where not exists (select 1 from public.lto_enquiry_tracker_for_leads t2 where t2.lead_id = l.id and t2.is_order_received_status in ('yes','no'))
), any_work as (
  select public.lto_norm_company(company_name) k from public.lto_enquiries
  union select public.lto_norm_company(company_name) from public.lto_leads
), calc as (
  select cm.uuid,
         coalesce(oc.c, 0) orders,
         case when (cm.client_code is not null and btrim(cm.client_code) <> '') or coalesce(oc.c,0) >= 1 then 'Existing'
              when exists (select 1 from open_work w where w.k = public.lto_norm_company(cm.company_name))
                or not exists (select 1 from any_work a where a.k = public.lto_norm_company(cm.company_name)) then 'New'
              else 'Lost' end ctype
    from public.lto_client_master cm
    left join oc on oc.k = public.lto_norm_company(cm.company_name)
)
update public.lto_client_master cm set total_orders = calc.orders, client_type = calc.ctype
  from calc where calc.uuid = cm.uuid;

alter table public.lto_client_master alter column client_type set not null;

-- Read view: append the new columns (and service_crm_name) at the end.
create or replace view public.lto_client_master_with_status as
 select cm.uuid, cm.created_at, cm.company_name, cm.client_name, cm.client_mobile_number, cm.state,
        cm.billing_address, cm.gst_number, cm.company_group_name, cm.sc_name, cm.crm_name, cm.state_code,
        cm.credit_days, cm.credit_limit, cm.updated_at, cm.client_code, cm."isRelevant", cm.sales_type,
        cm.already_in_tracker, cm.is_newly_converted,
        ((oe.has_open is not null) or (ol.has_open is not null)) as has_open_work,
        ((exists (select 1 from lto_enquiries e2 where lower(e2.company_name) = lower(cm.company_name)))
          or (exists (select 1 from lto_leads l2 where lower(l2.company_name) = lower(cm.company_name)))) as has_any_work,
        cm.service_crm_name, cm.client_type, cm.total_orders
   from lto_client_master cm
   left join lateral (select true as has_open from lto_enquiries e
          where lower(e.company_name) = lower(cm.company_name) and e.planned_at is not null
            and not exists (select 1 from lto_enquiry_tracker t
                             where t.enquiry_id = e.id and t.is_order_received_status = any (array['yes','no'])) limit 1) oe on true
   left join lateral (select true as has_open from lto_leads l
          join lto_call_tracker_for_leads ct on ct.lead_id = l.id and ct.planned_at is not null
          where lower(l.company_name) = lower(cm.company_name)
            and not exists (select 1 from lto_enquiry_tracker_for_leads t2
                             where t2.lead_id = l.id and t2.is_order_received_status = any (array['yes','no'])) limit 1) ol on true;

commit;

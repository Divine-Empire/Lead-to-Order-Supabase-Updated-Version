-- 67_client_type_preview.sql
-- Read-only helper for Client Master "Add Client": what client_type would the
-- system (lto_recompute_client_type, migration 55) give a company right now,
-- and why. Same matching rule as the trigger (lto_norm_company).
create or replace function public.lto_client_type_preview(p_company_name text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  k text := public.lto_norm_company(p_company_name);
  e_total int; e_open int; e_order int;
  l_total int; l_open int; l_order int;
  v_orders int; v_open boolean; v_any boolean; v_type text;
begin
  select count(*),
         count(*) filter (where e.planned_at is not null and not exists (select 1 from lto_enquiry_tracker t where t.enquiry_id=e.id and t.is_order_received_status in ('yes','no'))),
         count(*) filter (where exists (select 1 from lto_enquiry_tracker t where t.enquiry_id=e.id and t.is_order_received_status='yes'))
    into e_total, e_open, e_order
    from lto_enquiries e where public.lto_norm_company(e.company_name)=k;
  select count(*),
         count(*) filter (where exists (select 1 from lto_call_tracker_for_leads ct where ct.lead_id=l.id and ct.planned_at is not null)
                            and not exists (select 1 from lto_enquiry_tracker_for_leads t where t.lead_id=l.id and t.is_order_received_status in ('yes','no'))),
         count(*) filter (where exists (select 1 from lto_enquiry_tracker_for_leads t where t.lead_id=l.id and t.is_order_received_status='yes'))
    into l_total, l_open, l_order
    from lto_leads l where public.lto_norm_company(l.company_name)=k;
  v_orders := e_order + l_order;
  v_open := (e_open + l_open) > 0;
  v_any := (e_total + l_total) > 0;
  v_type := case when v_orders >= 1 then 'Existing' when v_open or not v_any then 'New' else 'Lost' end;
  return jsonb_build_object('suggested', v_type, 'orders', v_orders,
    'enquiries', e_total, 'open_enquiries', e_open, 'leads', l_total, 'open_leads', l_open);
end $$;
grant execute on function public.lto_client_type_preview(text) to anon, authenticated;

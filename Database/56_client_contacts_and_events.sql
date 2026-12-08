-- =====================================================================
-- 56_client_contacts_and_events.sql
-- Run against the production DB (nfwtbrmqvsejwwvraanf).
--
-- Splits the person details out of lto_client_master:
--   lto_client_contacts        one row per person of a company (FK -> master.uuid)
--   lto_client_contact_events  birthday / marriage anniversary per person
-- Old lto_client_master.client_name / client_mobile_number are COPIED, not
-- dropped -- they go in the final cleanup batch after the frontends switch.
-- =====================================================================
begin;

create table if not exists public.lto_client_contacts (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.lto_client_master(uuid) on delete cascade,
  person_name text,
  mobile      text,
  email       text,
  designation text,
  is_primary  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint lto_client_contacts_name_or_mobile check (
    coalesce(btrim(person_name), '') <> '' or coalesce(btrim(mobile), '') <> '')
);
create index if not exists lto_client_contacts_client_idx on public.lto_client_contacts (client_id);
create index if not exists lto_client_contacts_mobile_idx on public.lto_client_contacts (mobile);
-- at most one primary person per company
create unique index if not exists lto_client_contacts_one_primary
  on public.lto_client_contacts (client_id) where is_primary;

create or replace function public.lto_touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists trg_client_contacts_touch on public.lto_client_contacts;
create trigger trg_client_contacts_touch before update on public.lto_client_contacts
  for each row execute function public.lto_touch_updated_at();

create table if not exists public.lto_client_contact_events (
  id          uuid primary key default gen_random_uuid(),
  contact_id  uuid not null references public.lto_client_contacts(id) on delete cascade,
  event_type  text not null check (event_type in ('birthday', 'marriage_anniversary')),
  event_date  date not null,
  event_day   text,                       -- weekday name of event_date, set by trigger
  unique (contact_id, event_type)
);
create index if not exists lto_client_contact_events_contact_idx on public.lto_client_contact_events (contact_id);

create or replace function public.lto_set_event_day() returns trigger language plpgsql as $$
begin new.event_day := btrim(to_char(new.event_date, 'Day')); return new; end $$;

drop trigger if exists trg_contact_events_day on public.lto_client_contact_events;
create trigger trg_contact_events_day before insert or update of event_date on public.lto_client_contact_events
  for each row execute function public.lto_set_event_day();

alter table public.lto_client_contacts enable row level security;
alter table public.lto_client_contact_events enable row level security;
drop policy if exists allow_all_anon_authenticated on public.lto_client_contacts;
create policy allow_all_anon_authenticated on public.lto_client_contacts for all using (true) with check (true);
drop policy if exists allow_all_anon_authenticated on public.lto_client_contact_events;
create policy allow_all_anon_authenticated on public.lto_client_contact_events for all using (true) with check (true);
grant all on public.lto_client_contacts, public.lto_client_contact_events to anon, authenticated, service_role;

-- One-time data copy: master name + mobile(s) -> contacts. A mobile field
-- holding several numbers ("98.. / 86..") becomes one row per number; the
-- first row is the company's primary contact.
insert into public.lto_client_contacts (client_id, person_name, mobile, is_primary)
select cm.uuid,
       nullif(btrim(cm.client_name), ''),
       nullif(btrim(m.num), ''),
       (m.ord = 1)
  from public.lto_client_master cm
  cross join lateral (
    select num, ord
      from regexp_split_to_table(coalesce(cm.client_mobile_number, ''), '\s*[/,;]\s*') with ordinality as t(num, ord)
     where btrim(num) <> '' or ord = 1
  ) m
 where coalesce(btrim(cm.client_name), '') <> '' or coalesce(btrim(cm.client_mobile_number), '') <> ''
on conflict do nothing;

commit;

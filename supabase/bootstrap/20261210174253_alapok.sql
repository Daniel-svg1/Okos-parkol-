begin;

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  name varchar(100) not null,
  email varchar(255) not null unique,
  role varchar(20) not null default 'user' check (role in ('user', 'admin')),
  balance numeric(14,2) not null default 0
    check (balance >= 0 and balance < 1000000000000)
);

alter table public.users enable row level security;
revoke all on table public.users from anon, authenticated;
grant select on table public.users to authenticated;

create policy "Read own Smart Parking profile" on public.users
  for select to authenticated using ((select auth.uid()) = id);

create or replace function public.smart_parking_sync_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.users (id, name, email, role)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), 'User'), 100),
    new.email,
    'user'
  )
  on conflict (id) do update set name = excluded.name, email = excluded.email;
  return new;
end;
$$;

revoke all on function public.smart_parking_sync_user() from public, anon, authenticated;
create trigger smart_parking_user_profile
  after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function public.smart_parking_sync_user();

create table public.parking_spaces (
  id integer primary key check (id > 0),
  label varchar(10) not null unique check (length(trim(label)) > 0),
  occupied boolean not null default false,
  hourly_rate numeric(8,2) not null default 5 check (hourly_rate >= 0),
  map_x integer not null check (map_x between 1 and 6),
  map_y integer not null check (map_y between 1 and 99),
  unique (map_x, map_y)
);

alter table public.parking_spaces enable row level security;
revoke all on table public.parking_spaces from anon, authenticated;
grant select on table public.parking_spaces to authenticated;
grant select, update on table public.parking_spaces to service_role;

create policy "Signed in users read parking spaces" on public.parking_spaces
  for select to authenticated using ((select auth.uid()) is not null);

insert into public.parking_spaces (id, label, occupied, hourly_rate, map_x, map_y)
values
  (1, 'A1', false, 5, 1, 1),
  (2, 'A2', true, 5, 2, 1),
  (3, 'A3', false, 5, 3, 1),
  (4, 'A4', false, 5, 4, 1),
  (5, 'A5', false, 5, 5, 1),
  (6, 'A6', true, 5, 6, 1),
  (7, 'B1', false, 5, 1, 2),
  (8, 'B2', true, 5, 2, 2),
  (9, 'B3', false, 5, 3, 2),
  (10, 'B4', false, 5, 4, 2),
  (11, 'B5', true, 5, 5, 2),
  (12, 'B6', false, 5, 6, 2)
on conflict do nothing;

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete set null,
  parking_space_id integer not null references public.parking_spaces(id),
  start_time timestamptz not null,
  end_time timestamptz not null,
  actual_start timestamptz,
  actual_end timestamptz,
  status varchar(20) not null default 'confirmed'
    check (status in ('confirmed', 'completed', 'cancelled')),
  check (end_time > start_time)
);

create index bookings_active_space
  on public.bookings (parking_space_id, start_time, end_time)
  where status = 'confirmed';

create index bookings_user_schedule on public.bookings (user_id, start_time);

alter table public.bookings enable row level security;
revoke all on table public.bookings from anon, authenticated;
grant select on table public.bookings to authenticated;
grant select, insert, update on table public.bookings to service_role;

create policy "Users read own bookings" on public.bookings
  for select to authenticated using ((select auth.uid()) = user_id);

create schema smart_parking_private;
revoke all on schema smart_parking_private from public, anon, authenticated;
create table smart_parking_private.admin_config (
  singleton boolean primary key default true check (singleton),
  secret_hash text not null check (length(secret_hash) = 64)
);
alter table smart_parking_private.admin_config enable row level security;
revoke all on table smart_parking_private.admin_config from public, anon, authenticated;
grant usage on schema smart_parking_private to authenticated;

commit;

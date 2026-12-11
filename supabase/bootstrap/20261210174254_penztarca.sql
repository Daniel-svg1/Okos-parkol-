begin;

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  booking_id uuid unique references public.bookings(id),
  kind text not null check (kind in ('top_up', 'booking')),
  amount numeric(12,2) not null check (amount >= 0 and amount < 10000000000),
  hourly_rate numeric(8,2),
  status text not null default 'paid' check (status in ('paid', 'refunded')),
  paid_at timestamptz not null default clock_timestamp(),
  refunded_at timestamptz,
  request_id uuid,
  unique (user_id, request_id),
  check ((kind = 'top_up' and booking_id is null and request_id is not null
          and amount > 0 and hourly_rate is null and status = 'paid')
      or (kind = 'booking' and booking_id is not null and request_id is null
          and hourly_rate is not null and hourly_rate >= 0)),
  check ((status = 'paid' and refunded_at is null) or (status = 'refunded' and refunded_at is not null))
);

create index payments_user_history on public.payments (user_id, paid_at desc);
alter table public.payments enable row level security;
revoke all on table public.payments from public, anon, authenticated;
grant select on table public.payments to authenticated;
create policy "Users read own payments" on public.payments for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function smart_parking_private.wallet_overview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  available numeric;
  entries jsonb;
begin
  if caller is null then
    raise sqlstate 'PT401' using message = 'Sign in required';
  end if;
  select u.balance into available from public.users u where u.id = caller;
  if not found then
    raise sqlstate 'PT401' using message = 'Profile not found';
  end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t.sort_time desc), '[]'::jsonb)
    into entries from (
      select p.id, p.kind, p.amount::text, p.status, p.paid_at, p.refunded_at, s.label,
             coalesce(p.refunded_at, p.paid_at) as sort_time
      from public.payments p
      left join public.bookings b on b.id = p.booking_id
      left join public.parking_spaces s on s.id = b.parking_space_id
      where p.user_id = caller
      order by coalesce(p.refunded_at, p.paid_at) desc, p.id desc limit 10
    ) t;
  return jsonb_build_object('balance', available::text, 'transactions', entries);
end;
$$;

create or replace function smart_parking_private.wallet_top_up(p_amount numeric, p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  available numeric;
  previous public.payments%rowtype;
begin
  if caller is null then
    raise sqlstate 'PT401' using message = 'Sign in required';
  end if;
  if p_amount is null or p_amount < 0.01 or p_amount > 1000000
     or p_amount <> round(p_amount, 2) or p_request_id is null then
    raise sqlstate 'PT400' using message = 'Invalid amount or request';
  end if;
  select u.balance into available from public.users u where u.id = caller for update;
  if not found then
    raise sqlstate 'PT401' using message = 'Profile not found';
  end if;
  select * into previous from public.payments p where p.user_id = caller and p.request_id = p_request_id;
  if found then
    if previous.kind <> 'top_up' or previous.amount <> p_amount then
      raise sqlstate 'PT400' using message = 'Request already used';
    end if;
    return jsonb_build_object('balance', available::text);
  end if;
  if available + p_amount >= 1000000000000 then
    raise sqlstate 'PT400' using message = 'Balance limit reached';
  end if;
  update public.users set balance = balance + p_amount where id = caller returning balance into available;
  insert into public.payments (user_id, kind, amount, request_id)
    values (caller, 'top_up', p_amount, p_request_id);
  return jsonb_build_object('balance', available::text);
end;
$$;

create or replace function smart_parking_private.charge_booking()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  available numeric;
  price numeric;
  rate numeric;
begin
  if new.user_id is null or new.status <> 'confirmed' then
    return new;
  end if;
  select u.balance into available from public.users u where u.id = new.user_id for update;
  if not found then
    raise sqlstate 'PT401' using message = 'Profile not found';
  end if;
  select s.hourly_rate into rate from public.parking_spaces s where s.id = new.parking_space_id;
  price := round(ceil(extract(epoch from (new.end_time - new.start_time)) / 60) * rate / 60, 2);
  if available < price then
    raise sqlstate 'PT402' using message = 'Insufficient balance';
  end if;
  update public.users set balance = balance - price where id = new.user_id;
  insert into public.payments (user_id, booking_id, kind, amount, hourly_rate)
    values (new.user_id, new.id, 'booking', price, rate);
  return new;
end;
$$;

create or replace function smart_parking_private.refund_cancelled_booking()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  payment public.payments%rowtype;
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.payments set status = 'refunded', refunded_at = clock_timestamp()
      where booking_id = new.id and kind = 'booking' and status = 'paid'
      returning * into payment;
    if found then
      update public.users set balance = balance + payment.amount where id = payment.user_id;
    end if;
  end if;
  return new;
end;
$$;

create trigger smart_parking_charge_booking after insert on public.bookings
  for each row execute function smart_parking_private.charge_booking();
create trigger smart_parking_refund_cancelled_booking after update of status on public.bookings
  for each row execute function smart_parking_private.refund_cancelled_booking();

revoke all on function smart_parking_private.charge_booking() from public, anon, authenticated;
revoke all on function smart_parking_private.refund_cancelled_booking() from public, anon, authenticated;
revoke all on function smart_parking_private.wallet_overview() from public, anon;
revoke all on function smart_parking_private.wallet_top_up(numeric, uuid) from public, anon;
grant execute on function smart_parking_private.wallet_overview() to authenticated;
grant execute on function smart_parking_private.wallet_top_up(numeric, uuid) to authenticated;

create or replace function public.smart_parking_wallet_overview()
returns jsonb
language sql security invoker set search_path = ''
as $$ select smart_parking_private.wallet_overview(); $$;

create or replace function public.smart_parking_wallet_top_up(p_amount numeric, p_request_id uuid)
returns jsonb
language sql security invoker set search_path = ''
as $$ select smart_parking_private.wallet_top_up(p_amount, p_request_id); $$;

revoke all on function public.smart_parking_wallet_overview() from public, anon;
revoke all on function public.smart_parking_wallet_top_up(numeric, uuid) from public, anon;
grant execute on function public.smart_parking_wallet_overview() to authenticated;
grant execute on function public.smart_parking_wallet_top_up(numeric, uuid) to authenticated;

commit;

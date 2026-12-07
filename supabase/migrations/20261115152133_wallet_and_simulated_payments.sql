-- A bemutatóegyenleg feltöltése, a parkolási díj levonása és visszatérítése.
begin;

alter table public.users add column if not exists balance numeric(14,2) not null default 0
  check (balance >= 0 and balance < 1000000000000);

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
revoke insert, update, delete on table public.users from anon, authenticated;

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

create or replace function smart_parking_private.user_schedule()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  instant timestamptz := clock_timestamp();
  today date := (instant at time zone 'Europe/Bucharest')::date;
  midnight timestamptz := (today + 1)::timestamp at time zone 'Europe/Bucharest';
  spaces jsonb;
  intervals jsonb;
  bookings jsonb;
begin
  if caller is null or not exists (select 1 from public.users where id = caller) then
    raise sqlstate 'PT401' using message = 'Sign in required';
  end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.map_y, s.map_x), '[]'::jsonb)
    into spaces from public.smart_parking_map() s;
  select coalesce(jsonb_agg(jsonb_build_object(
    'parking_space_id', b.parking_space_id, 'start_time', b.start_time, 'end_time', b.end_time
  ) order by b.start_time), '[]'::jsonb) into intervals
    from public.bookings b where b.status = 'confirmed'
      and b.end_time > instant and b.start_time < midnight;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id, 'parking_space_id', b.parking_space_id,
    'start_time', b.start_time, 'end_time', b.end_time,
    'actual_start', b.actual_start, 'actual_end', b.actual_end,
    'status', b.status, 'hourly_rate', coalesce(p.hourly_rate, s.hourly_rate),
    'payment_status', p.status,
    'estimated_total', coalesce(p.amount, round(ceil(extract(epoch from (b.end_time - b.start_time)) / 60) * s.hourly_rate / 60, 2))
  ) order by b.start_time desc), '[]'::jsonb) into bookings
    from public.bookings b join public.parking_spaces s on s.id = b.parking_space_id
    left join public.payments p on p.booking_id = b.id and p.kind = 'booking'
    where b.user_id = caller;
  return jsonb_build_object('spaces', spaces, 'intervals', intervals, 'bookings', bookings,
    'schedule_date', today, 'server_time', instant, 'timezone', 'Europe/Bucharest');
end;
$$;

create or replace function smart_parking_private.user_action(
  p_action text, p_booking_id uuid default null, p_space_id integer default null,
  p_day date default null, p_start text default null, p_end text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  target public.parking_spaces%rowtype;
  booking public.bookings%rowtype;
  target_id integer;
  identifier uuid;
  instant timestamptz;
  today date;
  midnight timestamptz;
  starts_at timestamptz;
  ends_at timestamptz;
begin
  if caller is null then
    raise sqlstate 'PT401' using message = 'Sign in required';
  end if;
  perform id from public.users where id = caller;
  if not found then
    raise sqlstate 'PT401' using message = 'Profile not found';
  end if;
  if p_action is null or p_action not in ('reserve', 'cancel', 'start', 'finish') then
    raise sqlstate 'PT400' using message = 'Invalid booking action';
  end if;

  if p_action = 'reserve' then
    if p_space_id is null or p_space_id < 1 then
      raise sqlstate 'PT400' using message = 'Choose a parking space';
    end if;
    target_id := p_space_id;
  else
    select * into booking from public.bookings where id = p_booking_id and user_id = caller;
    if not found then
      raise sqlstate 'PT404' using message = 'Booking not found';
    end if;
    target_id := booking.parking_space_id;
  end if;

  select * into target from public.parking_spaces where id = target_id for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Space not found';
  end if;
  if p_action <> 'reserve' then
    select * into booking from public.bookings
      where id = p_booking_id and user_id = caller for update;
    if not found then
      raise sqlstate 'PT404' using message = 'Booking not found';
    end if;
    if booking.status <> 'confirmed' then
      raise sqlstate 'PT409' using message = 'Booking already closed';
    end if;
  end if;

  perform id from public.users where id = caller for update;
  if not found then
    raise sqlstate 'PT401' using message = 'Profile not found';
  end if;

  instant := clock_timestamp();
  if p_action = 'reserve' then
    today := (instant at time zone 'Europe/Bucharest')::date;
    midnight := (today + 1)::timestamp at time zone 'Europe/Bucharest';
    if p_day is null or p_day <> today or p_start is null or p_end is null
       or p_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or p_end !~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' then
      raise sqlstate 'PT400' using message = 'Choose times for today';
    end if;
    starts_at := (p_day + p_start::time) at time zone 'Europe/Bucharest';
    ends_at := case when p_end = '24:00' then midnight
      else (p_day + p_end::time) at time zone 'Europe/Bucharest' end;
    if starts_at < date_trunc('minute', instant) or ends_at <= starts_at
       or ends_at > midnight or ends_at <= instant then
      raise sqlstate 'PT400' using message = 'Choose times between now and midnight';
    end if;
    starts_at := greatest(starts_at, instant);
    if (target.occupied and starts_at <= instant) or exists (
      select 1 from public.bookings b where b.parking_space_id = target_id and b.status = 'confirmed'
        and b.start_time < ends_at and b.end_time > starts_at
    ) then
      raise sqlstate 'PT409' using message = 'Space unavailable for this interval';
    end if;
    insert into public.bookings (user_id, parking_space_id, start_time, end_time, status)
      values (caller, target_id, starts_at, ends_at, 'confirmed') returning id into identifier;
  elsif p_action = 'cancel' then
    if booking.actual_start is not null or booking.end_time <= instant then
      raise sqlstate 'PT409' using message = 'Booking cannot be cancelled';
    end if;
    update public.bookings set status = 'cancelled' where id = booking.id;
    identifier := booking.id;
  elsif p_action = 'start' then
    if booking.actual_start is not null and booking.actual_end is null then
      return jsonb_build_object('ok', true, 'booking_id', booking.id);
    end if;
    if booking.start_time > instant or booking.end_time <= instant or target.occupied
       or booking.actual_end is not null or exists (
         select 1 from public.bookings b where b.user_id = caller and b.status = 'confirmed'
           and b.actual_start is not null and b.actual_end is null
       ) or exists (
         select 1 from public.bookings b where b.parking_space_id = target_id
           and b.id <> booking.id and b.status = 'confirmed'
           and b.start_time <= instant and b.end_time > instant
       ) then
      raise sqlstate 'PT409' using message = 'Parking cannot be started';
    end if;
    update public.bookings set actual_start = instant where id = booking.id;
    update public.parking_spaces set occupied = true where id = target_id;
    identifier := booking.id;
  else
    if booking.actual_start is null or booking.actual_end is not null then
      raise sqlstate 'PT409' using message = 'No active parking to finish';
    end if;
    update public.bookings set actual_end = instant, status = 'completed' where id = booking.id;
    update public.parking_spaces set occupied = false where id = target_id;
    identifier := booking.id;
  end if;
  return jsonb_build_object('ok', true, 'booking_id', identifier);
end;
$$;


notify pgrst, 'reload schema';
commit;

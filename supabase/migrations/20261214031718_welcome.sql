begin;

-- Each account publishes on its own topic. Clients can observe both topics,
-- without having to trust a claimed identity inside a Presence payload.
create policy saitnal_presence_read on realtime.messages for select to authenticated
using (
  extension = 'presence' and exists (
    select 1 from public.members m
    where m.couple_id = (select saitnal_private.my_couple())
      and (select realtime.topic()) = 'saitnal:' || m.user_id::text
  )
);
create policy saitnal_presence_publish on realtime.messages for insert to authenticated
with check (
  extension = 'presence' and (select saitnal_private.my_couple()) is not null
  and (select realtime.topic()) = 'saitnal:' || (select auth.uid())::text
);

-- Store only the most recent celebration, separately from shared data.
create table saitnal_private.last_celebration (
  user_id uuid primary key references public.members on delete cascade,
  day date not null
);
alter table saitnal_private.last_celebration enable row level security;
revoke all on saitnal_private.last_celebration from public, anon, authenticated;

create function saitnal_private.claim_event() returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if saitnal_private.my_couple() is null then return false; end if;
  insert into saitnal_private.last_celebration as previous(user_id, day)
    values (auth.uid(), (now() at time zone 'Asia/Seoul')::date)
    on conflict(user_id) do update set day = excluded.day
    where previous.day < excluded.day;
  return found;
end $$;
create function public.claim_saitnal_event() returns boolean
language sql security invoker set search_path = '' as $$
  select saitnal_private.claim_event()
$$;
revoke all on function saitnal_private.claim_event(), public.claim_saitnal_event() from public, anon;
grant execute on function saitnal_private.claim_event(), public.claim_saitnal_event() to authenticated;

commit;

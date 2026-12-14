begin;

-- Retire both RPC entry points and their private implementations. Existing
-- couples, Auth IDs, authored content and Storage paths stay in place.
drop function public.connect_space(text, date, text);
drop function public.renew_invite();
drop function saitnal_private.connect_space(text, date, text);
drop function saitnal_private.renew_invite();
alter table public.couples drop column invite_code, drop column invite_until;

alter table public.members add column birthday date;
grant update(birthday) on public.members to authenticated;

-- Check uniqueness at the end of an UPDATE so a legacy couple that joined
-- in reverse order can swap seats without deleting either member.
alter table public.members
  drop constraint members_couple_id_slot_key,
  add constraint members_couple_id_slot_key unique (couple_id,slot)
    deferrable initially immediate;

create table saitnal_private.pair (
  singleton boolean primary key default true check (singleton),
  couple_id uuid not null references public.couples(id),
  wonseok_id uuid not null,
  yana_id uuid not null,
  check (wonseok_id <> yana_id)
);
alter table saitnal_private.pair enable row level security;
revoke all on saitnal_private.pair from public, anon, authenticated;
grant usage on schema saitnal_private to service_role;
grant select, insert on saitnal_private.pair to service_role;
grant select, insert on public.couples, public.members to service_role;
grant update(slot) on public.members to service_role;

-- All existing data and Storage policies call this function. Before the
-- two Auth IDs have been bound, access is closed, including for legacy users.
create or replace function saitnal_private.my_couple() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.couple_id
  from public.members m join saitnal_private.pair p on p.couple_id = m.couple_id
  where m.user_id = (select auth.uid())
    and m.user_id = case m.slot when 1 then p.wonseok_id else p.yana_id end
$$;

alter policy member_rename on public.members
  using (user_id = (select auth.uid()) and couple_id = (select saitnal_private.my_couple()))
  with check (user_id = (select auth.uid()) and couple_id = (select saitnal_private.my_couple()));

-- Only the local provisioning script, authenticated as service_role, can
-- call this invoker function. Its writes succeed or fail as one transaction.
create function public.setup_saitnal_pair(wonseok uuid, yana uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  configured saitnal_private.pair%rowtype;
  room uuid;
  room_count integer;
begin
  if wonseok is null or yana is null or wonseok = yana then
    raise exception '서로 다른 두 계정이 필요해요.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('saitnal_private.pair', 0));
  select * into configured from saitnal_private.pair;
  if found then
    if configured.wonseok_id <> wonseok or configured.yana_id <> yana then
      raise exception '이미 다른 계정에 연결된 공간이에요. 기존 계정을 확인해 주세요.';
    end if;
    if (select count(*) from public.members where couple_id = configured.couple_id
        and ((user_id = wonseok and slot = 1) or (user_id = yana and slot = 2))) <> 2 then
      raise exception '기존 공간의 계정 정보를 확인해 주세요.';
    end if;
    return configured.couple_id;
  end if;

  select count(distinct couple_id), (array_agg(couple_id))[1] into room_count, room
    from public.members where user_id in (wonseok, yana);
  if room_count > 1 then
    raise exception '두 계정이 서로 다른 기존 공간을 사용 중이에요.';
  end if;
  if room is null then
    if exists (select 1 from public.members) then
      raise exception '기존 공간이 있어요. 설정에 사용한 두 계정의 UID를 확인해 주세요.';
    end if;
    insert into public.couples(start_day) values ('2026-11-23') returning id into room;
  elsif exists (select 1 from public.members
                where couple_id = room and user_id not in (wonseok, yana)) then
    raise exception '기존 공간에 다른 계정이 연결되어 있어요.';
  end if;

  update public.members
    set slot = case when user_id = wonseok then 1 else 2 end
    where couple_id = room and ((user_id = wonseok and slot = 2) or (user_id = yana and slot = 1));
  insert into public.members (user_id, couple_id, slot, nickname)
    values (wonseok, room, 1, '원석'), (yana, room, 2, '야나')
    on conflict (user_id) do nothing;
  insert into saitnal_private.pair (couple_id, wonseok_id, yana_id)
    values (room, wonseok, yana);
  return room;
end $$;
revoke all on function public.setup_saitnal_pair(uuid, uuid) from public, anon, authenticated;
grant execute on function public.setup_saitnal_pair(uuid, uuid) to service_role;

drop function public.save_profile(text, date, text);
create function public.save_profile(
  nick text,
  since_day date,
  photo_path text default null,
  birthday_day date default null,
  change_birthday boolean default false
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  room uuid := saitnal_private.my_couple();
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if room is null then raise exception '계정 설정을 확인해 주세요.'; end if;
  if since_day > today then raise exception '시작일을 확인해 주세요.'; end if;
  if change_birthday and birthday_day > today then raise exception '생일을 확인해 주세요.'; end if;
  update public.members
    set nickname = trim(nick), birthday = case when change_birthday then birthday_day else birthday end
    where user_id = auth.uid() and
      (nickname is distinct from trim(nick) or (change_birthday and birthday is distinct from birthday_day));
  if since_day is not null or photo_path is not null then
    update public.couples
      set start_day = coalesce(since_day, start_day), cover_path = coalesce(photo_path, cover_path)
      where id = room;
  end if;
end $$;
revoke all on function public.save_profile(text, date, text, date, boolean) from public, anon;
grant execute on function public.save_profile(text, date, text, date, boolean) to authenticated;

commit;

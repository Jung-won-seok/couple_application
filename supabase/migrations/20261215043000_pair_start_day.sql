begin;

-- Only provisioning a brand-new room uses the corrected date. Re-running setup
-- for any existing pair keeps its profile, even when it still says Nov 23.
create or replace function public.setup_saitnal_pair(wonseok uuid, yana uuid) returns uuid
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
    insert into public.couples(start_day) values (date '2026-11-22') returning id into room;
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

commit;

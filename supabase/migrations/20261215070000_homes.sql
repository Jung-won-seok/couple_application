begin;

-- One current pin per member. No addresses, location history or place links.
alter table public.couples add column homes_revision bigint not null default 0;
create unique index members_couple_user on public.members(couple_id,user_id);
create table public.homes (
  couple_id uuid not null,
  user_id uuid primary key,
  lat double precision not null check (lat between -85.05112878 and 85.05112878),
  lng double precision not null check (lng between -180 and 180),
  revision uuid not null default gen_random_uuid(),
  foreign key (couple_id,user_id) references public.members(couple_id,user_id) on delete cascade
);
create index homes_by_couple on public.homes(couple_id);

-- All direct writes are denied, including the owner's. Only the two RPCs
-- below can change a pin. The caller must still own the claimed seat.
alter table public.homes enable row level security;
revoke all on public.homes from public,anon,authenticated;
grant select on public.homes to authenticated;
create policy homes_read on public.homes for select to authenticated
  using (couple_id=(select saitnal_private.my_couple()));

-- couple_revision increments the shared polling token in the same update.
create function saitnal_private.touch_homes()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.couples set homes_revision=homes_revision+1
    where id=case when tg_op='DELETE' then old.couple_id else new.couple_id end;
  return null;
end $$;
revoke all on function saitnal_private.touch_homes() from public,anon,authenticated;
create trigger touch_homes after insert or update or delete on public.homes
  for each row execute function saitnal_private.touch_homes();

-- Never trust the submitted IDs for row selection, even if the client
-- switched accounts during an edit. UUIDs guard against delete/recreate ABA.
create function saitnal_private.change_home(
  target_couple uuid, target_user uuid, expected_revision uuid,
  latitude double precision, longitude double precision, removing boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  room uuid := saitnal_private.my_couple();
  actor uuid := auth.uid();
  saved public.homes%rowtype;
begin
  if room is null or actor is null or target_couple is distinct from room
     or target_user is distinct from actor then
    raise exception '내 집 위치만 변경할 수 있어요.' using errcode='42501';
  end if;
  if removing then
    delete from public.homes
      where couple_id=room and user_id=actor and revision=expected_revision;
    return to_jsonb(found);
  end if;
  -- Reject invalid input before any row is formed or returned in an error.
  if latitude is null or latitude not between -85.05112878 and 85.05112878
     or longitude is null or longitude not between -180 and 180 then
    raise exception '위치를 다시 선택해 주세요.' using errcode='22023';
  end if;
  if expected_revision is null then
    insert into public.homes(couple_id,user_id,lat,lng)
      values(room,actor,latitude,longitude)
      on conflict (user_id) do nothing returning * into saved;
  else
    update public.homes set lat=latitude,lng=longitude,revision=gen_random_uuid()
      where couple_id=room and user_id=actor and revision=expected_revision
      returning * into saved;
  end if;
  if not found then return null; end if;
  return to_jsonb(saved);
end $$;

create function public.save_home(
  target_couple uuid, target_user uuid, latitude double precision,
  longitude double precision, expected_revision uuid
) returns jsonb language sql security invoker set search_path='' as $$
  select saitnal_private.change_home(target_couple,target_user,expected_revision,latitude,longitude,false)
$$;
create function public.remove_home(target_couple uuid, target_user uuid, expected_revision uuid)
returns boolean language sql security invoker set search_path='' as $$
  select saitnal_private.change_home(target_couple,target_user,expected_revision,null,null,true)::boolean
$$;
revoke all on function
  saitnal_private.change_home(uuid,uuid,uuid,double precision,double precision,boolean),
  public.save_home(uuid,uuid,double precision,double precision,uuid),
  public.remove_home(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function
  saitnal_private.change_home(uuid,uuid,uuid,double precision,double precision,boolean),
  public.save_home(uuid,uuid,double precision,double precision,uuid),
  public.remove_home(uuid,uuid,uuid) to authenticated;

commit;

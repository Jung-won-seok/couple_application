begin;

-- These associations never edit plans.stops, media.plan_id or Storage.
-- Composite foreign keys prevent cross-couple edges even outside the API.
alter table public.couples add column links_revision bigint not null default 0;
create unique index media_couple_id_id on public.media(couple_id,id);

create table public.place_plan_links (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null,
  place_id uuid not null,
  plan_id uuid not null,
  created_at timestamptz not null default now(),
  unique (place_id,plan_id),
  foreign key (couple_id,place_id) references public.places(couple_id,id) on delete cascade,
  foreign key (couple_id,plan_id) references public.plans(couple_id,id) on delete cascade
);
create index place_links_by_date on public.place_plan_links(couple_id,plan_id);

create table public.place_media (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null,
  place_id uuid not null,
  media_id uuid not null,
  is_cover boolean not null default false,
  created_at timestamptz not null default now(),
  unique (place_id,media_id),
  foreign key (couple_id,place_id) references public.places(couple_id,id) on delete cascade,
  foreign key (couple_id,media_id) references public.media(couple_id,id) on delete cascade
);
create index place_links_by_photo on public.place_media(couple_id,media_id);
create unique index one_place_cover on public.place_media(place_id) where is_cover;

alter table public.place_plan_links enable row level security;
alter table public.place_media enable row level security;
revoke all on public.place_plan_links,public.place_media from public,anon,authenticated;
grant select,delete,insert(couple_id,place_id,plan_id) on public.place_plan_links to authenticated;
grant select,delete,insert(couple_id,place_id,media_id) on public.place_media to authenticated;

-- RLS on places hides the links on archive. Moving a date back to the
-- bucket list hides its links until it is scheduled again.
create policy active_place_dates on public.place_plan_links for all to authenticated
  using(couple_id=(select saitnal_private.my_couple())
    and exists(select 1 from public.places p where p.id=place_plan_links.place_id)
    and exists(select 1 from public.plans d where d.id=place_plan_links.plan_id
      and d.kind='date' and d.start_day is not null));
create policy active_place_photos on public.place_media for all to authenticated
  using(couple_id=(select saitnal_private.my_couple())
    and exists(select 1 from public.places p where p.id=place_media.place_id)
    and exists(select 1 from public.media m where m.id=place_media.media_id and m.mime like 'image/%'));
create policy uploader_detaches_photo on public.place_media as restrictive for delete to authenticated
  using(exists(select 1 from public.media m where m.id=place_media.media_id and m.author_id=(select auth.uid())));

-- Wait for any concurrent archive / schedule change before adding a link.
create function saitnal_private.lock_link_parents()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.places where id=new.place_id and couple_id=new.couple_id
    and archived_at is null for share;
  if not found then raise exception '장소를 다시 확인해 주세요.'; end if;
  if tg_table_name='place_plan_links' then
    perform 1 from public.plans where id=new.plan_id and couple_id=new.couple_id
      and kind='date' and start_day is not null for share;
    if not found then raise exception '날짜가 있는 데이트만 연결할 수 있어요.'; end if;
  end if;
  return new;
end $$;
create trigger lock_link_parents before insert on public.place_plan_links
  for each row execute function saitnal_private.lock_link_parents();
create trigger lock_link_parents before insert on public.place_media
  for each row execute function saitnal_private.lock_link_parents();

-- Existing couple_revision also bumps the version polled by both devices.
-- Counts and covers change independently of the album and map data.
create function saitnal_private.touch_place_links()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.couples set links_revision=links_revision+1
    where id=case when tg_op='DELETE' then old.couple_id else new.couple_id end;
  return null;
end $$;
create trigger touch_place_links after insert or delete on public.place_plan_links
  for each row execute function saitnal_private.touch_place_links();
create trigger touch_place_links after insert or delete on public.place_media
  for each row execute function saitnal_private.touch_place_links();
create trigger touch_place_cover after update of is_cover on public.place_media
  for each row when (new.is_cover) execute function saitnal_private.touch_place_links();
create trigger touch_archived_links after update of archived_at on public.places
  for each row when (old.archived_at is distinct from new.archived_at)
  execute function saitnal_private.touch_place_links();
create trigger touch_scheduled_links after update of start_day on public.plans
  for each row when ((old.start_day is null) <> (new.start_day is null))
  execute function saitnal_private.touch_place_links();

-- is_cover cannot be changed through table grants. Serialize competing
-- choices for this place and check both link rows before clearing anything.
create function saitnal_private.change_place_cover(target_place uuid, target_media uuid, expected_cover uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  room uuid := saitnal_private.my_couple();
  prior uuid;
begin
  if auth.uid() is null or room is null then return false; end if;
  perform 1 from public.places where id=target_place and couple_id=room
    and archived_at is null for no key update;
  if not found then return false; end if;
  select media_id into prior from public.place_media
    where couple_id=room and place_id=target_place and is_cover for update;
  if prior is distinct from expected_cover then return false; end if;
  perform 1 from public.place_media
    where couple_id=room and place_id=target_place and media_id=target_media for update;
  if not found then return false; end if;
  if prior=target_media then return true; end if;
  update public.place_media set is_cover=false
    where couple_id=room and place_id=target_place and is_cover;
  update public.place_media set is_cover=true
    where couple_id=room and place_id=target_place and media_id=target_media;
  return true;
end $$;
create function public.set_place_cover(target_place uuid, target_media uuid, expected_cover uuid)
returns boolean language sql security invoker set search_path='' as $$
  select saitnal_private.change_place_cover(target_place,target_media,expected_cover)
$$;

-- Register the uploaded original, optional thumbnail and first place link
-- atomically. Use normal album RLS, file checks and server-owned author.
-- A lost response may be retried with the same UUID and immutable path.
create function public.register_place_photo(target_place uuid, item jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare
  room uuid := saitnal_private.my_couple();
  photo uuid := (item->>'id')::uuid;
begin
  if room is null or room is distinct from (item->>'couple_id')::uuid
    or item->>'plan_id' is not null or (item->>'mime') not like 'image/%' then
    raise exception '장소에 등록할 사진을 확인해 주세요.';
  end if;
  -- Take the place lock before the album trigger locks the couple.
  perform 1 from public.places where id=target_place and couple_id=room
    and archived_at is null for share;
  if not found then raise exception '장소를 다시 확인해 주세요.'; end if;
  insert into public.media(id,couple_id,path,mime,day,caption,fourcut,favorite,
      thumbnail_path,width,height,file_size)
    values(photo,room,item->>'path',item->>'mime',(item->>'day')::date,coalesce(item->>'caption',''),
      coalesce((item->>'fourcut')::boolean,false),coalesce((item->>'favorite')::boolean,false),
      item->>'thumbnail_path',(item->>'width')::integer,(item->>'height')::integer,
      (item->>'file_size')::bigint)
    on conflict (id) do nothing;
  if found then
    insert into public.place_media(couple_id,place_id,media_id) values(room,target_place,photo);
  elsif not exists (
    select 1 from public.media m join public.place_media pm on m.id=pm.media_id
      where m.id=photo and m.author_id=auth.uid() and m.couple_id=room and m.path=item->>'path'
        and pm.place_id=target_place
  ) then
    -- Do not recreate a link that the uploader subsequently removed.
    raise exception '사진 연결이 변경됐어요. 앨범을 확인해 주세요.';
  end if;
  return true;
end $$;

revoke all on function saitnal_private.lock_link_parents(),saitnal_private.touch_place_links()
  from public,anon,authenticated;
revoke all on function saitnal_private.change_place_cover(uuid,uuid,uuid),
  public.set_place_cover(uuid,uuid,uuid),public.register_place_photo(uuid,jsonb)
  from public,anon,authenticated;
grant execute on function saitnal_private.change_place_cover(uuid,uuid,uuid),
  public.set_place_cover(uuid,uuid,uuid),public.register_place_photo(uuid,jsonb)
  to authenticated;

commit;

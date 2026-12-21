begin;

-- Text-only reviews must not contribute a made-up score to either user's average.
alter table public.place_reviews alter column rating drop not null,
  add constraint review_has_content check (rating is not null or btrim(body) <> '');

-- Extend existing image associations to album videos. The existing restrictive
-- uploader-only delete policy, active-place visibility and composite FKs remain.
create policy active_place_videos on public.place_media for all to authenticated
  using (couple_id=(select saitnal_private.my_couple())
    and exists(select 1 from public.places p where p.id=place_media.place_id)
    and exists(select 1 from public.media m where m.id=place_media.media_id and m.mime like 'video/%'));

-- The cover RPC runs as its owner and must never promote a video.
create function saitnal_private.check_place_cover_image() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.is_cover and not exists (
    select 1 from public.media where id=new.media_id and couple_id=new.couple_id and mime like 'image/%'
  ) then raise exception 'image required'; end if;
  return new;
end $$;
revoke all on function saitnal_private.check_place_cover_image() from public;
create trigger check_place_cover_image before insert or update of is_cover,media_id on public.place_media
  for each row execute function saitnal_private.check_place_cover_image();

-- Add only newly selected links. A stale revision, deleted target or failed
-- review must roll back the whole visit, including revision changes.
create function public.record_place_visit(
  place_key uuid, seen_revision integer, visited date, again boolean,
  stars integer, impression text, dish text, date_key uuid, media_keys jsonb
) returns uuid language plpgsql security invoker set search_path='' as $$
declare room uuid;
begin
  if visited is null or visited > (current_timestamp at time zone 'Asia/Seoul')::date then
    raise exception 'invalid visit day';
  end if;
  update public.places set visited_on=visited, revisit=again
    where id=place_key and revision=seen_revision and visited_on is null
    returning couple_id into room;
  if not found then raise exception 'visit changed' using errcode='40001'; end if;
  if stars is not null or btrim(impression)<>'' or btrim(dish)<>'' then
    insert into public.place_reviews(couple_id,place_id,rating,body,menu)
      values(room,place_key,stars,impression,dish);
  end if;
  if date_key is not null then
    insert into public.place_plan_links(couple_id,place_id,plan_id)
      values(room,place_key,date_key) on conflict (place_id,plan_id) do nothing;
  end if;
  insert into public.place_media(couple_id,place_id,media_id)
    select room,place_key,value::uuid from jsonb_array_elements_text(media_keys)
    on conflict (place_id,media_id) do nothing;
  return place_key;
end $$;
revoke all on function public.record_place_visit(uuid,integer,date,boolean,integer,text,text,uuid,jsonb)
  from public,anon;
grant execute on function public.record_place_visit(uuid,integer,date,boolean,integer,text,text,uuid,jsonb)
  to authenticated;
commit;

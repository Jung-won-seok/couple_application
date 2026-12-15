begin;

-- "room/author/r2/id.ext" identifies a private R2 object independently of
-- today's upload destination. The existing Storage bucket and files stay put.
-- Very early versions accepted arbitrary nested keys. Never reinterpret one
-- of those as an R2 object, even if it happens to match our new convention.
do $$
begin
  if exists(select 1 from public.media where split_part(path,'/',3)='r2')
    or exists(select 1 from public.couples where split_part(cover_path,'/',3)='r2')
    or exists(select 1 from public.media_cleanup where split_part(path,'/',3)='r2') then
    raise exception 'Existing Supabase paths use the reserved R2 namespace. Review before migration.';
  end if;
end $$;

alter table public.media
  drop constraint media_file_size_check,
  drop constraint media_thumbnail_location,
  add constraint media_file_size_check check (
    case when split_part(path,'/',3) = 'r2'
      then file_size is not null and file_size between 1 and
        case when mime like 'video/%' then 1073741824 else 52428800 end
      else file_size is null or file_size between 1 and 52428800 end
  ),
  add constraint media_thumbnail_location check (
    thumbnail_path is null or (
      thumbnail_path = couple_id::text || '/' || author_id::text ||
        case when split_part(path,'/',3) = 'r2' then '/r2/' else '/' end ||
        id::text || '.thumb.jpg' and thumbnail_path <> path
    )
  );

-- Reserve the new namespace. A Supabase upload cannot impersonate R2, and
-- an empty storage.objects search cannot acknowledge an R2 cleanup job.
create policy reserve_r2_namespace on storage.objects as restrictive
  for insert to authenticated with check (
    bucket_id <> 'saitnal-media' or split_part(name,'/',3) <> 'r2'
  );
create policy r2_cleanup_service_only on public.media_cleanup as restrictive
  for delete to authenticated using (split_part(path,'/',3) <> 'r2');

-- One receipt per original. Nothing here grants read access to a file.
-- Retain a closed receipt after cleanup so a late completion cannot revive it.
create table saitnal_private.r2_receipts (
  media_id uuid primary key,
  couple_id uuid not null,
  author_id uuid not null,
  path text not null unique,
  mime text,
  file_size bigint,
  thumbnail_size bigint check (thumbnail_size between 1 and 52428800),
  closed boolean not null default false,
  check (path ~ ('^'||couple_id::text||'/'||author_id::text||'/r2/'||media_id::text||
    '[.](jpg|jpeg|png|webp|gif|heic|heif|avif|mp4|mov|m4v|webm)$')),
  check (closed or (mime is not null and file_size is not null and
    file_size between 1 and case when mime like 'video/%' then 1073741824 else 52428800 end
    and mime = case split_part(path,'.',2)
      when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg' when 'png' then 'image/png'
      when 'gif' then 'image/gif' when 'webp' then 'image/webp' when 'avif' then 'image/avif'
      when 'heic' then 'image/heic' when 'heif' then 'image/heif'
      when 'mp4' then 'video/mp4' when 'mov' then 'video/quicktime' when 'm4v' then 'video/x-m4v'
      when 'webm' then 'video/webm' end))
);
alter table saitnal_private.r2_receipts enable row level security;
revoke all on saitnal_private.r2_receipts from public, anon, authenticated, service_role;

-- The private server key does not carry a member's auth.uid(). Bind server
-- operations to the same fixed seats used by saitnal_private.my_couple().
create function saitnal_private.r2_room(who uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select m.couple_id from public.members m join saitnal_private.pair p on p.couple_id=m.couple_id
    where m.user_id=who and m.user_id=case m.slot when 1 then p.wonseok_id else p.yana_id end
$$;

create function public.r2_upload_state(media_id uuid, owner_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  room uuid := saitnal_private.r2_room(owner_id);
  receipt saitnal_private.r2_receipts%rowtype;
begin
  if room is null or media_id is null then return 'denied'; end if;
  select * into receipt from saitnal_private.r2_receipts r where r.media_id=$1;
  if found then
    if receipt.author_id<>owner_id or receipt.couple_id<>room then return 'denied'; end if;
    if receipt.closed then return 'closed'; end if;
    if exists(select 1 from public.media where id=$1 and path=receipt.path) then return 'active'; end if;
  end if;
  if exists(select 1 from public.media where id=$1)
    or exists(select 1 from public.media_cleanup where id=$1) then return 'denied'; end if;
  return 'open';
end $$;

-- Called only after the API has verified the object in R2. A retry must
-- describe the same bytes, MIME type and immutable server-issued path.
create function public.verify_r2_upload(item jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  photo uuid := (item->>'id')::uuid;
  owner_id uuid := (item->>'author_id')::uuid;
  room uuid := saitnal_private.r2_room(owner_id);
  original text := item->>'path';
  kind text := item->>'mime';
  bytes bigint := (item->>'file_size')::bigint;
begin
  if room is null or room is distinct from (item->>'couple_id')::uuid
    or photo is null or original is null or kind is null or bytes is null then
    raise exception 'Invalid R2 receipt' using errcode='42501';
  end if;
  perform 1 from public.couples where id=room for no key update;
  if public.r2_upload_state(photo, owner_id) in ('closed','denied') then
    raise exception 'R2 upload unavailable' using errcode='42501';
  end if;
  if original=room::text||'/'||owner_id::text||'/r2/'||photo::text||'.thumb.jpg' then
    update saitnal_private.r2_receipts r set thumbnail_size=bytes
      where r.media_id=photo and r.author_id=owner_id and r.couple_id=room and not r.closed
        and kind='image/jpeg' and (r.thumbnail_size is null or r.thumbnail_size=bytes);
    if not found then raise exception 'Invalid R2 thumbnail'; end if;
  else
    insert into saitnal_private.r2_receipts(media_id,couple_id,author_id,path,mime,file_size)
      values(photo,room,owner_id,original,kind,bytes) on conflict (media_id) do nothing;
    if not found and not exists(
        select 1 from saitnal_private.r2_receipts r where r.media_id=photo and not r.closed
          and r.couple_id=room and r.author_id=owner_id and r.path=original
          and r.mime=kind and r.file_size=bytes
    ) then raise exception 'R2 upload changed'; end if;
  end if;
  return true;
end $$;

-- Keep the original Supabase checks for all legacy paths. Both authenticated
-- media inserts and register_place_photo run these same BEFORE triggers.
create function saitnal_private.check_r2_album_files()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.author_id is distinct from auth.uid()
     or new.couple_id is distinct from saitnal_private.my_couple() then
    raise exception 'R2 owner mismatch' using errcode='42501';
  end if;
  perform 1 from public.couples where id=new.couple_id for no key update;
  if not exists(
    select 1 from saitnal_private.r2_receipts r where r.media_id=new.id and not r.closed
      and r.author_id=new.author_id and r.couple_id=new.couple_id and r.path=new.path
      and r.mime=new.mime and r.file_size=new.file_size
      and (new.thumbnail_path is null or r.thumbnail_size is not null)
  ) or exists(select 1 from public.media_cleanup where id=new.id or path=new.path) then
    raise exception 'Unverified R2 object' using errcode='42501';
  end if;
  if tg_op='UPDATE' and old.thumbnail_path is not null
    and new.thumbnail_path is distinct from old.thumbnail_path then
    raise exception 'Existing thumbnail is immutable';
  end if;
  if tg_op='UPDATE' and new.thumbnail_path is not null then
    delete from saitnal_private.thumbnail_leases where media_id=new.id;
  end if;
  return new;
end $$;
drop trigger check_album_files on public.media;
create trigger check_album_files before insert or update of thumbnail_path,duration,width,height,file_size
  on public.media for each row when (split_part(new.path,'/',3)<>'r2')
  execute function saitnal_private.check_album_files();
create trigger check_r2_album_files before insert or update of thumbnail_path,duration,width,height,file_size
  on public.media for each row when (split_part(new.path,'/',3)='r2')
  execute function saitnal_private.check_r2_album_files();

create function saitnal_private.check_r2_cover()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists(
    select 1 from public.media m where m.couple_id=new.id and m.mime like 'image/%'
      and new.cover_path in (m.path,m.thumbnail_path)
  ) then raise exception '프로필 사진으로 사용할 수 없는 파일이에요.'; end if;
  return new;
end $$;
drop trigger check_cover_file on public.couples;
create trigger check_cover_file before update of cover_path on public.couples
  for each row when (new.cover_path is not null and old.cover_path is distinct from new.cover_path
    and split_part(new.cover_path,'/',3)<>'r2')
  execute function saitnal_private.check_cover_file();
create trigger check_r2_cover before update of cover_path on public.couples
  for each row when (new.cover_path is not null and old.cover_path is distinct from new.cover_path
    and split_part(new.cover_path,'/',3)='r2')
  execute function saitnal_private.check_r2_cover();

-- Deletion and a server-authenticated cancellation share a lock with
-- registration and cover changes. Always enqueue the possible late thumbnail.
create function public.r2_abandon_upload(media_id uuid, original_path text, owner_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  room uuid := saitnal_private.r2_room(owner_id);
  base text := room::text||'/'||owner_id::text||'/r2/'||media_id::text;
  cover text;
begin
  if base is null or original_path is null
    or original_path !~ ('^'||base||'[.](jpg|jpeg|png|webp|gif|heic|heif|avif|mp4|mov|m4v|webm)$') then
    return false;
  end if;
  select cover_path into cover from public.couples where id=room for no key update;
  if cover in (original_path, base||'.thumb.jpg') or exists(select 1 from public.media where id=$1)
    or exists(select 1 from public.media_cleanup where id=$1 and path<>original_path) then
    return false;
  end if;
  insert into saitnal_private.r2_receipts as r(media_id,couple_id,author_id,path,closed)
    values($1,room,owner_id,original_path,true) on conflict on constraint r2_receipts_pkey
    do update set closed=true where not r.closed and r.path=original_path;
  if found then
    insert into public.media_cleanup(id,couple_id,author_id,path,thumbnail_path)
      values($1,room,owner_id,original_path,base||'.thumb.jpg');
    return true;
  end if;
  return exists(select 1 from saitnal_private.r2_receipts r
    where r.media_id=$1 and r.closed and r.path=original_path);
end $$;

create function saitnal_private.enqueue_r2_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.r2_abandon_upload(old.id,old.path,old.author_id) then
    raise exception '프로필 사진이나 사용 중인 파일은 삭제할 수 없어요.';
  end if;
  return null;
end $$;
drop trigger enqueue_media_delete on public.media;
create trigger enqueue_media_delete after delete on public.media
  for each row when (split_part(old.path,'/',3)<>'r2')
  execute function saitnal_private.enqueue_media_delete();
create trigger enqueue_r2_delete after delete on public.media
  for each row when (split_part(old.path,'/',3)='r2')
  execute function saitnal_private.enqueue_r2_delete();

-- The API calls this only after both deletes have succeeded in R2.
create function public.ack_r2_cleanup(media_id uuid, original_path text, owner_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from public.media_cleanup q using saitnal_private.r2_receipts r
    where q.id=$1 and q.path=original_path and q.author_id=owner_id
      and q.couple_id=saitnal_private.r2_room(owner_id)
      and r.media_id=q.id and r.path=q.path and r.closed;
  return found;
end $$;

revoke all on function saitnal_private.r2_room(uuid),saitnal_private.check_r2_album_files(),
  saitnal_private.check_r2_cover(),saitnal_private.enqueue_r2_delete(),
  public.r2_upload_state(uuid,uuid),public.verify_r2_upload(jsonb),
  public.r2_abandon_upload(uuid,text,uuid),public.ack_r2_cleanup(uuid,text,uuid)
  from public,anon,authenticated;
grant execute on function public.r2_upload_state(uuid,uuid),public.verify_r2_upload(jsonb),
  public.r2_abandon_upload(uuid,text,uuid),public.ack_r2_cleanup(uuid,text,uuid)
  to service_role;

commit;

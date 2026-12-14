begin;

-- Existing originals, album dates, authors and date links are not rewritten.
alter table public.media
  add column favorite boolean not null default false,
  add column thumbnail_path text,
  add column duration numeric check (duration > 0 and duration < 'Infinity'::numeric),
  add column width integer check (width > 0),
  add column height integer check (height > 0),
  add column file_size bigint check (file_size between 1 and 52428800),
  add constraint media_thumbnail_location check (
    thumbnail_path is null or
    (thumbnail_path = couple_id::text || '/' || author_id::text || '/' || id::text || '.thumb.jpg'
     and thumbnail_path <> path)
  );
create unique index media_thumbnails on public.media(thumbnail_path)
  where thumbnail_path is not null;
create index media_recent on public.media(couple_id,created_at desc,id);
grant update(favorite,thumbnail_path,duration,width,height,file_size) on public.media to authenticated;
grant delete on public.media to authenticated;
create policy media_delete_own on public.media for delete to authenticated
  using(author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple()));

-- The existing couples BEFORE UPDATE trigger also increments revision. Update
-- both counters with a single row write even when deleting many items at once.
alter table public.couples add column media_revision bigint not null default 0;
create function saitnal_private.touch_album()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.couples set media_revision=media_revision+1
    where id in (select couple_id from changed_media);
  return null;
end $$;
drop trigger touch_space on public.media;
create trigger album_added after insert on public.media
  referencing new table as changed_media for each statement execute function saitnal_private.touch_album();
create trigger album_changed after update on public.media
  referencing new table as changed_media for each statement execute function saitnal_private.touch_album();
create trigger album_removed after delete on public.media
  referencing old table as changed_media for each statement execute function saitnal_private.touch_album();

-- Delete metadata and enqueue the exact object keys in the same transaction.
-- Storage must be called through its API and may be offline at commit time.
create table public.media_cleanup (
  id uuid primary key,
  couple_id uuid not null,
  author_id uuid not null,
  path text not null unique,
  thumbnail_path text unique,
  created_at timestamptz not null default now()
);
alter table public.media_cleanup enable row level security;
revoke all on public.media_cleanup from public,anon,authenticated;
grant select,delete on public.media_cleanup to authenticated;
create policy cleanup_read on public.media_cleanup for select to authenticated
  using(author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple()));
create policy cleanup_ack on public.media_cleanup for delete to authenticated using(
  author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple())
  and not exists (
    select 1 from storage.objects o where o.bucket_id='saitnal-media'
      and o.name in (media_cleanup.path,media_cleanup.thumbnail_path)
  )
);

-- Leases do not update couples.revision. Only attaching the finished thumbnail
-- changes the shared album. Expiry also handles a suspended or closed PWA.
create table saitnal_private.thumbnail_leases (
  media_id uuid primary key references public.media(id) on delete cascade,
  token uuid not null,
  expires_at timestamptz not null
);
alter table saitnal_private.thumbnail_leases enable row level security;
revoke all on saitnal_private.thumbnail_leases from public,anon,authenticated;

create function saitnal_private.thumbnail_lease(item uuid, release_token uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare acquired uuid;
begin
  perform 1 from public.media
    where id=item and author_id=auth.uid() and couple_id=saitnal_private.my_couple()
      and thumbnail_path is null for update;
  if not found then return null; end if;
  if release_token is not null then
    delete from saitnal_private.thumbnail_leases where media_id=item and token=release_token
      returning token into acquired;
  else
    insert into saitnal_private.thumbnail_leases as l(media_id,token,expires_at)
      values(item,gen_random_uuid(),now()+interval '120 seconds')
      on conflict(media_id) do update set token=excluded.token, expires_at=excluded.expires_at
        where l.expires_at<=now()
      returning token into acquired;
  end if;
  return acquired;
end $$;
create function public.claim_media_thumbnail(media_id uuid)
returns uuid language sql security invoker set search_path='' as $$
  select saitnal_private.thumbnail_lease(media_id,null)
$$;
create function public.release_media_thumbnail(media_id uuid, claim_id uuid)
returns boolean language sql strict security invoker set search_path='' as $$
  select saitnal_private.thumbnail_lease(media_id,claim_id) is not null
$$;

-- Shared edits to captions, dates, favorites and categories remain possible.
-- Technical fields and the original file belong to the uploader.
create function saitnal_private.check_album_files()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.author_id is distinct from auth.uid() or new.couple_id is distinct from saitnal_private.my_couple() then
    raise exception '직접 올린 파일의 정보만 등록할 수 있어요.' using errcode='42501';
  end if;
  if tg_op='INSERT' then
    -- Serialize against cancelled uploads and cover changes in the same room.
    perform 1 from public.couples where id=new.couple_id for no key update;
    if split_part(new.path,'/',1)<>new.couple_id::text or split_part(new.path,'/',2)<>new.author_id::text
      or new.path !~ '^[a-f0-9-]+/[a-f0-9-]+/[a-zA-Z0-9_-]+[.][a-zA-Z0-9]+$'
      or exists(select 1 from public.media_cleanup where id=new.id or path=new.path)
      or not exists(select 1 from storage.objects where bucket_id='saitnal-media' and name=new.path) then
      raise exception '원본 파일의 저장 상태를 확인해 주세요.';
    end if;
  elsif old.thumbnail_path is not null and new.thumbnail_path is distinct from old.thumbnail_path then
    raise exception '이미 등록한 미리보기는 바꿀 수 없어요.';
  end if;
  if new.thumbnail_path is not null then
    if new.thumbnail_path<>new.couple_id::text||'/'||new.author_id::text||'/'||new.id::text||'.thumb.jpg'
      or exists(select 1 from public.media where path=new.thumbnail_path)
      or not exists(select 1 from storage.objects where bucket_id='saitnal-media' and name=new.thumbnail_path) then
      raise exception '미리보기 파일의 저장 상태를 확인해 주세요.';
    end if;
    if tg_op='UPDATE' then
      delete from saitnal_private.thumbnail_leases where media_id=new.id;
    end if;
  end if;
  return new;
end $$;
create trigger check_album_files before insert or update of thumbnail_path,duration,width,height,file_size
  on public.media for each row execute function saitnal_private.check_album_files();

create function saitnal_private.enqueue_media_delete()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  cover text;
  thumb text := old.couple_id::text || '/' || old.author_id::text || '/' || old.id::text || '.thumb.jpg';
begin
  select cover_path into cover from public.couples where id=old.couple_id for no key update;
  if cover in (old.path,old.thumbnail_path) then
    raise exception '커플 프로필에 사용 중인 사진이에요. 프로필 사진을 먼저 변경해 주세요.';
  end if;
  -- A thumbnail may have reached Storage just before the metadata UPDATE.
  -- Never enqueue an unrelated legacy original or cover under the same name.
  if old.thumbnail_path is null and
    (thumb=cover or thumb=old.path or exists(select 1 from public.media where path=thumb)) then
    thumb:=null;
  end if;
  insert into public.media_cleanup(id,couple_id,author_id,path,thumbnail_path)
    values(old.id,old.couple_id,old.author_id,old.path,thumb);
  return null;
end $$;
create trigger enqueue_media_delete after delete on public.media
  for each row execute function saitnal_private.enqueue_media_delete();

-- A cancelled file may never have had a media record. Only the caller's own
-- generated paths can be queued, and the thumbnail key is derived here.
create function saitnal_private.abandon_upload(item uuid, original text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  room uuid := saitnal_private.my_couple();
  who uuid := auth.uid();
  base text := room::text || '/' || who::text || '/' || item::text;
  thumb text := base || '.thumb.jpg';
  cover text;
begin
  if base is null or original is null
    or original !~ ('^'||base||'[.](jpg|jpeg|png|webp|gif|heic|heif|avif|mp4|mov|m4v|webm)$') then
    return false;
  end if;
  select cover_path into cover from public.couples where id=room for no key update;
  if cover in (original,thumb) or exists(
    select 1 from public.media where id=item or path in (original,thumb)
  ) then return false; end if;
  insert into public.media_cleanup(id,couple_id,author_id,path,thumbnail_path)
    values(item,room,who,original,thumb) on conflict do nothing;
  return exists(select 1 from public.media_cleanup where id=item and path=original
    and author_id=who and couple_id=room);
end $$;
create function public.queue_abandoned_upload(media_id uuid, original_path text)
returns boolean language sql security invoker set search_path='' as $$
  select saitnal_private.abandon_upload(media_id,original_path)
$$;

-- A cover chosen after an album deletion must not reattach a queued object.
create function saitnal_private.check_cover_file()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.media_cleanup where new.cover_path in (path,thumbnail_path))
    or not exists(select 1 from storage.objects where bucket_id='saitnal-media' and name=new.cover_path) then
    raise exception '프로필 사진으로 사용할 수 없는 파일이에요.';
  end if;
  return new;
end $$;
create trigger check_cover_file before update of cover_path on public.couples
  for each row when (new.cover_path is not null and old.cover_path is distinct from new.cover_path)
  execute function saitnal_private.check_cover_file();

-- The original is uploaded before the preview. Late preview uploads are
-- refused after deletion even if a cleanup attempt has already finished.
create function saitnal_private.thumbnail_source_present(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select split_part(target,'/',1)=saitnal_private.my_couple()::text
    and split_part(target,'/',2)=auth.uid()::text
    and (
      exists(select 1 from public.media m where m.couple_id=saitnal_private.my_couple()
        and m.author_id=auth.uid() and m.id::text||'.thumb.jpg'=split_part(target,'/',3))
      or exists(select 1 from storage.objects o where o.bucket_id='saitnal-media'
        and o.name=any(array(select left(target,-10)||'.'||ext
          from unnest(array['jpg','jpeg','png','webp','gif','heic','heif','avif','mp4','mov','m4v','webm']) ext)))
    )
$$;
alter policy saitnal_files_add on storage.objects with check(
  bucket_id='saitnal-media' and split_part(name,'/',1)=(select saitnal_private.my_couple())::text
  and split_part(name,'/',2)=(select auth.uid())::text
  and not exists(select 1 from public.media_cleanup q where name in (q.path,q.thumbnail_path))
  and (right(name,10)<>'.thumb.jpg' or saitnal_private.thumbnail_source_present(name))
);
alter policy saitnal_files_remove on storage.objects using(
  bucket_id='saitnal-media' and split_part(name,'/',1)=(select saitnal_private.my_couple())::text
  and split_part(name,'/',2)=(select auth.uid())::text
  and not exists(select 1 from public.media m where name in (m.path,m.thumbnail_path))
  and not exists(select 1 from public.couples c where c.cover_path=name)
);

revoke all on function saitnal_private.touch_album(),saitnal_private.check_album_files(),saitnal_private.enqueue_media_delete(),
  saitnal_private.check_cover_file() from public,anon,authenticated;
revoke all on function saitnal_private.thumbnail_lease(uuid,uuid),saitnal_private.abandon_upload(uuid,text),
  saitnal_private.thumbnail_source_present(text),public.claim_media_thumbnail(uuid),
  public.release_media_thumbnail(uuid,uuid),public.queue_abandoned_upload(uuid,text)
  from public,anon,authenticated;
grant execute on function saitnal_private.thumbnail_lease(uuid,uuid),saitnal_private.abandon_upload(uuid,text),
  saitnal_private.thumbnail_source_present(text),public.claim_media_thumbnail(uuid),
  public.release_media_thumbnail(uuid,uuid),public.queue_abandoned_upload(uuid,text) to authenticated;

commit;

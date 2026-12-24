-- No historical object is removed or moved by this migration. A deployment
-- with live data on the retired provider needs an explicit export first.
begin;
do $$
begin
  if exists(select 1 from public.media where split_part(path,'/',3)='r2')
    or exists(select 1 from public.media_cleanup where split_part(path,'/',3)='r2')
    or exists(select 1 from saitnal_private.r2_receipts)
    or exists(select 1 from saitnal_private.drive_variants)
    or exists(select 1 from saitnal_private.drive_receipts)
    or exists(select 1 from saitnal_private.drive_settings where connected) then
    raise exception 'Legacy provider has data or an active connection. Stop and reconcile before switching.';
  end if;
end $$;

-- Archive old ledgers in place. The new gateway cannot mint legacy receipts.
revoke execute on function public.verify_r2_upload(jsonb) from public,anon,authenticated,service_role;
create policy retired_media_namespace on public.media as restrictive for insert to authenticated
  with check (split_part(path,'/',3)<>'r2');
alter table saitnal_private.drive_receipts drop constraint drive_receipts_provider_check,
  add constraint drive_receipts_provider_check check (provider in ('mock-drive','google-drive')),
  alter column provider set default 'google-drive';
do $$
declare c name;
begin
  select conname into strict c from pg_constraint where conrelid='saitnal_private.drive_receipts'::regclass
    and contype='c' and pg_get_constraintdef(oid) like '%mock:slot1:%';
  execute format('alter table saitnal_private.drive_receipts drop constraint %I',c);
end $$;
alter table saitnal_private.drive_receipts add constraint drive_identity check (
  drive_id is null or case when provider='mock-drive' then
    drive_id=encode(sha256(convert_to('mock:slot1:'||room::text||':album:'||id::text||':'||version::text,'UTF8')),'hex')
  else length(drive_id) between 4 and 256 and drive_id ~ '^[A-Za-z0-9_-]+$' end);
alter table saitnal_private.drive_variants drop constraint drive_variants_provider_check,
  add constraint drive_variants_provider_check check (provider in ('mock-drive','google-drive')),
  alter column provider set default 'google-drive';
alter table saitnal_private.drive_variants rename column budget_id to receipt_key;

create table saitnal_private.drive_imports (
  media_id uuid primary key,
  source_path text not null unique, source_thumbnail text, source_size bigint,
  target_path text not null unique, sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  switched_at timestamptz not null default now(), restored_at timestamptz
);
alter table saitnal_private.drive_imports enable row level security;
revoke all on saitnal_private.drive_imports from public, anon, authenticated, service_role;

create function saitnal_private.drive_cover()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.media m where m.couple_id=new.id and m.mime like 'image/%'
    and new.cover_path in (m.path,m.thumbnail_path)) then raise exception 'Unknown picture'; end if;
  return new;
end $$;
revoke all on function saitnal_private.drive_cover() from public,anon,authenticated,service_role;
drop trigger check_drive_cover on public.couples;
create trigger check_drive_cover before update of cover_path on public.couples
  for each row when (new.cover_path is not null and old.cover_path is distinct from new.cover_path
    and split_part(new.cover_path,'/',3)='drive') execute function saitnal_private.drive_cover();

create or replace function saitnal_private.drive_view(r saitnal_private.drive_receipts)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'provider',r.provider,'id',r.id, 'room',r.room, 'owner',r.author, 'mime',r.mime,
    'size',r.bytes, 'path',r.path, 'thumbnail',case when files.all_files ? 'poster'
      then r.room::text||'/'||r.author::text||'/drive/'||r.id::text||'.thumb.jpg' end,
    'driveId',r.drive_id, 'hash',r.sha256, 'version',r.version, 'preset',r.preset,
    'status',r.status, 'attached',r.linked_at is not null and r.status<>'deleted',
    'poster',files.all_files->'poster', 'playback',files.all_files->'playback',
    'plays',r.plays, 'lastPlayed',r.last_played, 'connected',s.connected,
    'consented',r.author=p.wonseok_id or coalesce(s.consent_for=p.yana_id,false),
    'cover',coalesce(c.cover_path in (r.path,m.thumbnail_path),false) or
      exists(select 1 from public.place_media where media_id=r.id and is_cover),
    'places',(select count(*) from public.place_media where media_id=r.id), 'stale',0
  )
  from saitnal_private.drive_settings s
    join saitnal_private.pair p on p.couple_id=s.room
    join public.couples c on c.id=s.room
    left join public.media m on m.id=r.id and m.path=r.path
    cross join lateral (
      select jsonb_object_agg(v.kind,jsonb_build_object(
        'key',v.object_key,'hash',v.sha256,'bytes',v.bytes,'receipt',v.receipt_key
      )) all_files
      from saitnal_private.drive_variants v
      where v.media_id=r.id and v.version=r.version and v.preset=r.preset
    ) files
  where s.room=r.room
$$;

create or replace function saitnal_private.record_drive_variant(r saitnal_private.drive_receipts, asset_kind text, f jsonb)
returns void language plpgsql set search_path='' as $$
begin
  insert into saitnal_private.drive_variants(media_id,version,preset,kind,object_key,bytes,sha256,receipt_key,provider)
    values(r.id,r.version,r.preset,asset_kind,f->>'key',(f->>'bytes')::bigint,f->>'hash',f->>'receipt',r.provider);
end $$;

-- This is a two-seat app. Serialize the short state transitions for one
-- pair on the same couples row as profile edits and album registration.
-- Never hold this lock across network requests or conversion.
create or replace function public.drive_assets(action text, input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := (input->>'owner')::uuid;
  photo uuid := (input->>'id')::uuid;
  space uuid;
  primary_user uuid;
  partner uuid;
  s saitnal_private.drive_settings%rowtype;
  r saitnal_private.drive_receipts%rowtype;
  j saitnal_private.drive_tasks%rowtype;
  ext text;
  variant text;
  fail_reason text := input->>'status';
  worker boolean := action in ('claim','complete','fail');
  covered boolean;
begin
  if worker then
    select couple_id into space from saitnal_private.pair;
  else
    select m.couple_id into space from public.members m join saitnal_private.pair p on p.couple_id=m.couple_id
      where m.user_id=actor and m.user_id=case m.slot when 1 then p.wonseok_id else p.yana_id end;
  end if;
  if space is null or action is null then raise exception 'Denied' using errcode='42501'; end if;
  perform 1 from public.couples where id=space for no key update;
  select wonseok_id,yana_id into primary_user,partner from saitnal_private.pair where couple_id=space;
  insert into saitnal_private.drive_settings(room) values(space) on conflict do nothing;
  select * into s from saitnal_private.drive_settings where room=space;
  if action='summary' then
    if actor is distinct from primary_user then raise exception 'Owner only' using errcode='42501'; end if;
    return jsonb_build_object(
      'originals',coalesce((select sum(bytes) from saitnal_private.drive_receipts where room=space and status<>'deleted' and verified_at is not null),0),
      'posters',coalesce((select sum(v.bytes) from saitnal_private.drive_variants v join saitnal_private.drive_receipts d on d.id=v.media_id where d.room=space and v.kind='poster' and d.status<>'deleted'),0),
      'playback',coalesce((select sum(v.bytes) from saitnal_private.drive_variants v join saitnal_private.drive_receipts d on d.id=v.media_id where d.room=space and v.kind='playback' and d.status<>'deleted'),0),
      'pending',(select count(*) from saitnal_private.drive_tasks t join saitnal_private.drive_receipts d on d.id=t.media_id where d.room=space and t.state in ('queued','running','failed')),
      'legacy',(select count(*) from public.media where couple_id=space and split_part(path,'/',3)<>'drive'),
      'migrated',(select count(*) from saitnal_private.drive_imports i join public.media m on m.id=i.media_id where m.couple_id=space and i.restored_at is null));
  end if;
  if action in ('settings','connect','disconnect','consent','revoke') then
    if action in ('connect','disconnect') then
      if actor<>primary_user then raise exception 'Owner only' using errcode='42501'; end if;
      if action='disconnect' and exists(
        select 1 from saitnal_private.drive_tasks where state='deleting'
      ) then raise exception 'Wait for cleanup confirmation'; end if;
      update saitnal_private.drive_settings set connected=action='connect'
        where room=space returning * into s;
    elsif action='consent' then
      if actor<>partner or not s.connected then raise exception 'Invalid consent' using errcode='42501'; end if;
      update saitnal_private.drive_settings set consent_for=actor, consent_at=now()
        where room=space returning * into s;
    elsif action='revoke' then
      if actor<>partner then raise exception 'Invalid consent' using errcode='42501'; end if;
      update saitnal_private.drive_settings set consent_for=null, consent_at=null
        where room=space returning * into s;
    end if;
    return jsonb_build_object('room',space,'owner',actor,'connected',s.connected,
      'consented',actor=primary_user or coalesce(s.consent_for=actor,false),
      'stale',case when actor=primary_user then
        (select count(*) from saitnal_private.drive_receipts where room=space
          and status<>'deleted' and stage_removed_at is null and created_at < now()-interval '24 hours')
        else 0 end);
  end if;

  if action='claim' then
    if not s.connected then return null; end if;
    -- A crashed conversion may resume after the lease expires.
    select t.* into j from saitnal_private.drive_tasks t
      join saitnal_private.drive_receipts d on d.id=t.media_id and d.version=t.version and d.preset=t.preset
      where d.room=space and t.job<>'purge'
        -- Retain cloud staging until required renditions and metadata are durable.
        and (t.job<>'stage' or d.provider='mock-drive' or d.status='deleted'
          or (exists(select 1 from saitnal_private.drive_variants v where v.media_id=d.id and v.kind='poster')
            and (d.mime not like 'video/%' or exists(select 1 from saitnal_private.drive_variants v
              where v.media_id=d.id and v.kind='playback'))))
        and (t.state='queued' or (t.state='running' and t.expires_at<=now()))
        and not exists(select 1 from saitnal_private.drive_tasks other where other.media_id=t.media_id
          and (other.state='deleting' or (other.state='running' and other.expires_at>now())))
      order by t.updated_at,case t.job when 'stage' then 0 when 'poster' then 1 when 'playback' then 2 else 3 end,
        t.media_id,t.target limit 1 for update of t;
    if not found then return null; end if;
    photo:=j.media_id;
  elsif action='begin' then
    if not s.connected then raise exception 'Drive offline' using errcode='08006'; end if;
    if actor<>primary_user and s.consent_for is distinct from actor then
      raise exception 'Partner consent required' using errcode='42501';
    end if;
    ext:=case input->>'mime'
      when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp'
      when 'image/gif' then 'gif' when 'image/avif' then 'avif'
      when 'image/heic' then 'heic' when 'image/heif' then 'heif'
      when 'video/mp4' then 'mp4' when 'video/quicktime' then 'mov'
      when 'video/x-m4v' then 'm4v' when 'video/webm' then 'webm' end;
    if ext is null or exists(select 1 from public.media_cleanup where id=photo)
      or exists(select 1 from public.media where id=photo and split_part(path,'/',3)<>'drive') then
      raise exception 'Invalid upload';
    end if;
    insert into saitnal_private.drive_receipts(id,room,author,path,mime,bytes,provider)
      values(photo,space,actor,space::text||'/'||actor::text||'/drive/'||photo::text||'.'||ext,
        input->>'mime',(input->>'size')::bigint,coalesce(input->>'provider','mock-drive'))
      on conflict (id) do nothing;
  end if;

  select * into r from saitnal_private.drive_receipts where id=photo and room=space for update;
  if not found and action='known' and photo is not null then return null; end if;
  if not found then raise exception 'Unknown asset' using errcode='42501'; end if;
  covered:=exists(select 1 from public.couples c join public.media m on m.couple_id=c.id
    where c.id=space and m.id=r.id and c.cover_path in (m.path,m.thumbnail_path))
    or exists(select 1 from public.place_media where media_id=r.id and is_cover);

  if action='claim' then
    update saitnal_private.drive_tasks set state='running', token=gen_random_uuid(), attempts=attempts+1,
      updated_at=now(),expires_at=now()+interval '2 hours'
      where media_id=r.id and version=r.version and preset=r.preset and job=j.job and target=j.target
      returning * into j;
    if not found then raise exception 'Stale job'; end if;
    return saitnal_private.drive_view(r)||jsonb_strip_nulls(jsonb_build_object(
      'job',j.job,'token',j.token,'target',nullif(j.target,'')));
  end if;

  if worker then
    select * into j from saitnal_private.drive_tasks
      where media_id=r.id and version=r.version and preset=r.preset and token=(input->>'token')::uuid
        and job=input->>'job' and state='running' and expires_at>now()
      for update;
    if not found then raise exception 'Invalid or expired job'; end if;
    if action='fail' then
      if fail_reason is null or fail_reason not in ('blocked','reconnect','failed') then
        raise exception 'Invalid failure reason';
      end if;
      update saitnal_private.drive_tasks set state='failed',reason=fail_reason,updated_at=now(),token=null
        where media_id=r.id and token=j.token;
      if j.job='playback' or (j.job='poster' and r.mime like 'image/%') then
        update saitnal_private.drive_receipts set status=fail_reason where id=r.id;
      end if;
    elsif action='complete' then
      if j.job in ('poster','playback') then
        if r.status='deleted' or r.linked_at is null or r.verified_at is null or
          (input->'file'->>'key') is distinct from
            ('v1/'||r.id::text||'/'||j.token::text||case j.job when 'poster' then '.jpg' else '.mp4' end)
          or (input->'file'->>'receipt') is distinct from
            (j.job||':'||r.id::text||':'||r.version::text||':'||r.preset||':'||j.token::text) then
          raise exception 'Cancelled job';
        end if;
        perform saitnal_private.record_drive_variant(r,j.job,input->'file');
        if j.job='poster' then
          update public.media set thumbnail_path=r.room::text||'/'||r.author::text||'/drive/'||r.id::text||'.thumb.jpg'
            where id=r.id and path=r.path and thumbnail_path is null;
          if not found then raise exception 'Cannot attach preview'; end if;
          if r.mime like 'image/%' then update saitnal_private.drive_receipts set status='stored' where id=r.id; end if;
        else
          update saitnal_private.drive_receipts set status='ready',play_until=now()+interval '60 seconds'
            where id=r.id;
        end if;
      elsif j.job='stage' then
        if r.status<>'deleted' and (r.linked_at is null or r.verified_at is null) then
          raise exception 'Unconfirmed original';
        end if;
        update saitnal_private.drive_receipts set stage_removed_at=now() where id=r.id;
      elsif j.job='trash' then
        if r.status<>'deleted' then raise exception 'Missing tombstone'; end if;
        update saitnal_private.drive_receipts set trashed_at=now() where id=r.id;
      elsif j.job='unlink' then
        if r.status<>'deleted' then raise exception 'Missing tombstone'; end if;
        delete from saitnal_private.drive_variants where media_id=r.id and version=r.version
          and preset=r.preset and kind=j.target;
      end if;
      update saitnal_private.drive_tasks set state='done',updated_at=now(),token=null
        where media_id=r.id and token=j.token;
    end if;

  elsif action in ('lookup','lease','played','enqueue') then
    if r.linked_at is null or r.status='deleted' or
      not exists(select 1 from public.media where id=r.id and path=r.path and couple_id=space) then
      raise exception 'Unpublished asset' using errcode='42501';
    end if;
    if action in ('lease','played') then
      if r.status<>'ready' or exists(select 1 from saitnal_private.drive_tasks
          where media_id=r.id and job='purge' and state='deleting') then
        raise exception 'Playback unavailable';
      end if;
      update saitnal_private.drive_receipts set play_until=now()+interval '10 minutes',
        plays=plays+case when action='played' then 1 else 0 end,
        last_played=case when action='played' then now() else last_played end where id=r.id;
    elsif action='enqueue' then
      if not s.connected then
        if r.status<>'ready' then update saitnal_private.drive_receipts set status='reconnect' where id=r.id; end if;
      else
        update saitnal_private.drive_tasks set state='queued',updated_at=now(),reason=null,expires_at=null
          where media_id=r.id and version=r.version and preset=r.preset
            and job in ('stage','poster') and state='failed';
        if r.status<>'ready' and r.mime like 'video/%' then
          perform saitnal_private.queue_drive(r,'playback');
          update saitnal_private.drive_receipts set status='preparing' where id=r.id;
        end if;
      end if;
    end if;

  elsif r.author is distinct from actor then
    raise exception 'Author only' using errcode='42501';
  elsif action in ('inspect','known') then
    return saitnal_private.drive_view(r);
  elsif action in ('begin','uploaded','verify') then
    if not s.connected then raise exception 'Drive offline' using errcode='08006'; end if;
    if actor<>primary_user and s.consent_for is distinct from actor then
      raise exception 'Partner consent required' using errcode='42501';
    end if;
    if r.status='deleted' then raise exception 'Upload closed'; end if;
    if action='begin' then
      if r.provider is distinct from coalesce(input->>'provider','mock-drive') or r.mime is distinct from (input->>'mime') or r.bytes is distinct from (input->>'size')::bigint then
        raise exception 'Upload changed';
      end if;
    elsif action='uploaded' then
      update saitnal_private.drive_receipts set status='uploaded' where id=r.id and status='uploading';
    elsif r.verified_at is not null then
      if r.drive_id is distinct from (input->>'driveId') or r.sha256 is distinct from (input->>'hash') then
        raise exception 'Changed Drive receipt';
      end if;
    else
      if r.status<>'uploaded' then raise exception 'Incomplete upload'; end if;
      update saitnal_private.drive_receipts set drive_id=input->>'driveId',sha256=input->>'hash',
        initial_playback=coalesce(input->>'initialPlayback','preparing'),
        verified_at=now(),status='stored' where id=r.id;
    end if;
  elsif action in ('cancel','delete') then
    if action='delete' and (input->'confirmed' is distinct from 'true'::jsonb or r.linked_at is null) then
      raise exception 'Explicit deletion required' using errcode='42501';
    end if;
    if r.status<>'deleted' then
      if action='cancel' and r.linked_at is not null then raise exception 'Already published'; end if;
      if covered or exists(select 1 from saitnal_private.drive_tasks where media_id=r.id and state='deleting') then
        raise exception 'Protected asset';
      end if;
      -- Invalidate every conversion token before detaching metadata. Late
      -- workers cannot publish a file or recreate an album item.
      update saitnal_private.drive_tasks set state='cancelled',token=null,updated_at=now()
        where media_id=r.id and state in ('queued','running','failed') and job<>'stage';
      update saitnal_private.drive_receipts set status='deleted' where id=r.id;
      delete from public.media where id=r.id and path=r.path;
      if r.stage_removed_at is null then perform saitnal_private.queue_drive(r,'stage'); end if;
      if r.drive_id is not null then perform saitnal_private.queue_drive(r,'trash'); end if;
      for variant in select kind from saitnal_private.drive_variants
          where media_id=r.id and version=r.version and preset=r.preset loop
        perform saitnal_private.queue_drive(r,'unlink',variant);
      end loop;
    end if;
  elsif action='retry' then
    update saitnal_private.drive_tasks set state='queued',reason=null,expires_at=null,updated_at=now()
      where media_id=r.id and version=r.version and preset=r.preset
        and job in ('stage','unlink','trash') and state='failed';
  else
    raise exception 'Invalid operation' using errcode='42501';
  end if;
  select * into r from saitnal_private.drive_receipts where id=photo;
  return saitnal_private.drive_view(r);
end $$;


revoke all on function public.drive_assets(text,jsonb) from public,anon,authenticated;
grant execute on function public.drive_assets(text,jsonb) to service_role;

create or replace function saitnal_private.check_album_files()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  -- No client has UPDATE(path). Only the service import transaction can
  -- produce a matching journal entry and change a previously frozen path.
  if tg_op='UPDATE' and old.path<>new.path and old.id=new.id
    and old.author_id=new.author_id and old.couple_id=new.couple_id
    and exists(select 1 from saitnal_private.drive_imports i where i.media_id=new.id and i.source_path=new.path and i.target_path=old.path and i.restored_at is not null and i.source_thumbnail is not distinct from new.thumbnail_path) then
    return new;
  end if;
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

create or replace function saitnal_private.check_drive_album()
returns trigger language plpgsql security definer set search_path='' as $$
declare r saitnal_private.drive_receipts%rowtype;
begin
  -- No client has UPDATE(path). Only the service import transaction can
  -- produce a matching journal entry and change a previously frozen path.
  if tg_op='UPDATE' and old.path<>new.path and old.id=new.id
    and old.author_id=new.author_id and old.couple_id=new.couple_id
    and exists(select 1 from saitnal_private.drive_imports i where i.media_id=new.id and i.target_path=new.path and i.source_path=old.path and i.restored_at is null and new.thumbnail_path is null) then
    return new;
  end if;
  perform 1 from public.couples where id=new.couple_id for no key update;
  select * into r from saitnal_private.drive_receipts
    where id=new.id and room=new.couple_id and author=new.author_id and path=new.path
      and mime=new.mime and bytes=new.file_size and status<>'deleted' and verified_at is not null
    for update;
  if not found or exists(select 1 from public.media_cleanup where id=new.id) then
    raise exception 'Unverified Drive original' using errcode='42501';
  end if;
  -- Only a worker attaching a verified poster can update the thumbnail
  -- without the author's JWT. Other technical edits remain author-only.
  if new.author_id is distinct from auth.uid() or new.couple_id is distinct from saitnal_private.my_couple() then
    if tg_op<>'UPDATE' or old.thumbnail_path is not null or new.thumbnail_path is null
      or row(old.width,old.height,old.duration,old.file_size)
        is distinct from row(new.width,new.height,new.duration,new.file_size) then
      raise exception 'Drive owner mismatch' using errcode='42501';
    end if;
  end if;
  if tg_op='UPDATE' and old.thumbnail_path is not null and old.thumbnail_path is distinct from new.thumbnail_path then
    raise exception 'Existing thumbnail is immutable';
  end if;
  if exists(select 1 from saitnal_private.drive_variants
            where media_id=r.id and version=r.version and preset=r.preset and kind='poster') then
    if tg_op='INSERT' and new.thumbnail_path is null then
      new.thumbnail_path:=r.room::text||'/'||r.author::text||'/drive/'||r.id::text||'.thumb.jpg';
    end if;
  elsif new.thumbnail_path is not null then
    raise exception 'Unverified Drive poster' using errcode='42501';
  end if;
  return new;
end $$;

-- No browser access. Preserve public IDs, dates, plans, favourites, place
-- links and author. Never delete source objects, even during rollback.
create function public.drive_import(operation text, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  room_id uuid;
  owner_id uuid;
  partner uuid;
  m public.media%rowtype;
  i saitnal_private.drive_imports%rowtype;
  r saitnal_private.drive_receipts%rowtype;
  target text;
  suffix text;
  length_bytes bigint;
  cover text;
begin
  select couple_id,wonseok_id,yana_id into strict room_id,owner_id,partner from saitnal_private.pair;
  if operation='inventory' then
    return jsonb_build_object(
      'pending',(select count(*) from public.media_cleanup),
      'unlinkedCover',(select count(*) from public.couples c where c.id=room_id and c.cover_path is not null
         and not exists(select 1 from public.media f where c.cover_path in (f.path,f.thumbnail_path))),
      'items',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'room',f.couple_id,
        'path',coalesce(j.source_path,f.path),'size',coalesce(j.source_size,f.file_size),'mime',f.mime,
        'hash',j.sha256,'active',j.media_id is not null and j.restored_at is null,
        'ready',coalesce(s.connected and (f.author_id=owner_id or s.consent_for=f.author_id),false),
        'day',f.day) order by f.id),'[]'::jsonb)
        from public.media f left join saitnal_private.drive_imports j on j.media_id=f.id
        left join saitnal_private.drive_settings s on s.room=f.couple_id
        where f.couple_id=room_id and (j.media_id is not null or split_part(f.path,'/',3)<>'drive')));
  end if;
  select cover_path into cover from public.couples where id=room_id for no key update;
  select * into strict m from public.media where id=(payload->>'id')::uuid and couple_id=room_id for update;
  select * into i from saitnal_private.drive_imports where media_id=m.id;
  if operation='rollback' then
    if i.media_id is null or i.restored_at is not null or i.target_path<>m.path
      or i.sha256 is distinct from payload->>'hash'
      or not exists(select 1 from storage.objects where bucket_id='saitnal-media' and name=i.source_path)
      or (i.source_thumbnail is not null and not exists(select 1 from storage.objects
        where bucket_id='saitnal-media' and name=i.source_thumbnail))
      or exists(select 1 from saitnal_private.drive_tasks where media_id=m.id and state in ('running','deleting'))
      then raise exception 'Rollback requires a verified, idle source'; end if;
    update saitnal_private.drive_imports set restored_at=now() where media_id=m.id;
    update saitnal_private.drive_tasks set state='cancelled',token=null where media_id=m.id and state in ('queued','failed');
    update saitnal_private.drive_receipts set linked_at=null where id=m.id;
    update public.media set path=i.source_path,thumbnail_path=i.source_thumbnail,file_size=i.source_size where id=m.id;
    if cover in (m.path,m.thumbnail_path) then
      update public.couples set cover_path=case when cover=m.thumbnail_path then coalesce(i.source_thumbnail,i.source_path)
        else i.source_path end where id=room_id;
    end if;
    return 'true'::jsonb;
  end if;
  if operation is distinct from 'switch' or m.path is distinct from payload->>'path'
    or m.path !~ '^[a-f0-9-]+/[a-f0-9-]+/[a-zA-Z0-9_-]+[.][a-zA-Z0-9]+$'
    or not exists(select 1 from storage.objects where bucket_id='saitnal-media' and name=m.path)
    or not exists(select 1 from saitnal_private.drive_settings where room=room_id and connected
        and (m.author_id=owner_id or (m.author_id=partner and consent_for=partner)))
    or exists(select 1 from public.media_cleanup where id=m.id or path=m.path)
    then raise exception 'Source or consent changed'; end if;
  length_bytes:=(payload->>'size')::bigint;
  if length_bytes is null or length_bytes<=0 or m.file_size<>length_bytes then raise exception 'Size changed'; end if;
  suffix:=lower(split_part(m.path,'.',2));
  target:=room_id::text||'/'||m.author_id::text||'/drive/'||m.id::text||'.'||suffix;
  if i.media_id is null then
    insert into saitnal_private.drive_imports(media_id,source_path,source_thumbnail,source_size,target_path,sha256)
      values(m.id,m.path,m.thumbnail_path,m.file_size,target,payload->>'hash');
    insert into saitnal_private.drive_receipts(id,room,author,path,mime,bytes,provider,drive_id,sha256,verified_at,
        linked_at,stage_removed_at,status) values (m.id,room_id,m.author_id,target,m.mime,length_bytes,
        'google-drive',payload->>'driveId',payload->>'hash',now(),now(),now(),
        case when m.mime like 'video/%' then 'preparing' else 'stored' end) returning * into r;
  else
    if i.restored_at is null or i.source_path<>m.path or i.sha256 is distinct from payload->>'hash'
      or i.source_thumbnail is distinct from m.thumbnail_path then raise exception 'Source changed'; end if;
    update saitnal_private.drive_imports set restored_at=null,switched_at=now() where media_id=m.id;
    update saitnal_private.drive_receipts set linked_at=now() where id=m.id and drive_id=payload->>'driveId'
      and status<>'deleted' returning * into strict r;
  end if;
  update public.media set path=target,thumbnail_path=null,file_size=length_bytes where id=m.id;
  if cover in (m.path,m.thumbnail_path) then update public.couples set cover_path=target where id=room_id; end if;
  if not exists(select 1 from saitnal_private.drive_variants where media_id=m.id and kind='poster') then
    perform saitnal_private.queue_drive(r,'poster');
  else
    update public.media set thumbnail_path=room_id::text||'/'||m.author_id::text||'/drive/'||m.id::text||'.thumb.jpg'
      where id=m.id;
  end if;
  if m.mime like 'video/%' and not exists(select 1 from saitnal_private.drive_variants where media_id=m.id and kind='playback') then
    perform saitnal_private.queue_drive(r,'playback');
  end if;
  return 'true'::jsonb;
end $$;
revoke all on function public.drive_import(text,jsonb) from public,anon,authenticated;
grant execute on function public.drive_import(text,jsonb) to service_role;
commit;

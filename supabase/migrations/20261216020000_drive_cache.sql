begin;

-- Paths in media follow the existing public album addressing convention.
-- A Drive address is an application identifier backed by a private receipt.
-- No Drive file ID, bearer token, bucket key or worker lease is public.
do $$
begin
  if exists(select 1 from public.media where split_part(path,'/',3)='drive')
    or exists(select 1 from public.couples where split_part(cover_path,'/',3)='drive')
    or exists(select 1 from public.media_cleanup where split_part(path,'/',3)='drive')
    or exists(select 1 from storage.objects where bucket_id='saitnal-media' and split_part(name,'/',3)='drive') then
    raise exception 'Existing objects use the Drive namespace. Review before migration.';
  end if;
end $$;

alter table public.media
  drop constraint media_file_size_check,
  drop constraint media_thumbnail_location,
  add constraint media_file_size_check check (
    case when split_part(path,'/',3) in ('r2','drive')
      then file_size is not null and file_size between 1 and
        case when mime like 'video/%' then 1073741824 else 52428800 end
      else file_size is null or file_size between 1 and 52428800 end
  ),
  add constraint media_thumbnail_location check (
    thumbnail_path is null or (
      thumbnail_path = couple_id::text || '/' || author_id::text ||
        case split_part(path,'/',3) when 'r2' then '/r2/' when 'drive' then '/drive/' else '/' end ||
        id::text || '.thumb.jpg' and thumbnail_path <> path
    )
  );

create policy reserve_drive_namespace on storage.objects as restrictive
  for insert to authenticated with check (
    bucket_id <> 'saitnal-media' or split_part(name,'/',3) <> 'drive'
  );
create policy drive_delete_service_only on public.media as restrictive
  for delete to authenticated using (split_part(path,'/',3) <> 'drive');

-- Mock identity only. A future approved provider would need a separate
-- migration with account verification and encrypted credentials.
create table saitnal_private.drive_settings (
  room uuid primary key references public.couples(id),
  connected boolean not null default false,
  consent_for uuid,
  consent_at timestamptz
);
create table saitnal_private.drive_receipts (
  id uuid primary key,
  room uuid not null references public.couples(id),
  author uuid not null,
  path text unique not null,
  mime text not null,
  bytes bigint not null check (bytes between 1 and case when mime like 'video/%' then 1073741824 else 52428800 end),
  provider text not null default 'mock-drive' check (provider='mock-drive'),
  drive_id text unique check (drive_id=encode(sha256(convert_to(
    'mock:slot1:'||room::text||':album:'||id::text||':'||version::text,'UTF8')),'hex')),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  verified_at timestamptz,
  version int not null default 1 check (version > 0),
  preset text not null default '720p-v1' check (preset='720p-v1'),
  initial_playback text not null default 'preparing'
    check (initial_playback in ('preparing','stored','blocked')),
  status text not null default 'uploading' check (status in
    ('uploading','uploaded','stored','preparing','ready','evicted','blocked','reconnect','failed','deleted')),
  created_at timestamptz not null default now(),
  linked_at timestamptz,
  stage_removed_at timestamptz,
  trashed_at timestamptz,
  play_until timestamptz,
  plays bigint not null default 0,
  last_played timestamptz,
  check (verified_at is null or (drive_id is not null and sha256 is not null)),
  check (linked_at is null or verified_at is not null)
);

create table saitnal_private.drive_variants (
  media_id uuid not null references saitnal_private.drive_receipts(id),
  version int not null,
  preset text not null,
  kind text not null check (kind in ('poster','playback')),
  provider text not null default 'private-r2' check (provider='private-r2'),
  mime text generated always as (case when kind='poster' then 'image/jpeg' else 'video/mp4' end) stored,
  object_key text unique not null check (
    length(object_key) between 1 and 1024 and object_key !~ '(^/|[?#:\\]|\.\.)'
  ),
  bytes bigint not null check (bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  budget_id text unique not null check (length(budget_id) between 1 and 512),
  verified_at timestamptz not null default now(),
  primary key(media_id,version,preset,kind)
);

-- One row per version/settings/operation. Keep completion and failure
-- evidence independently for each cleanup, even after public metadata is gone.
create table saitnal_private.drive_tasks (
  media_id uuid not null references saitnal_private.drive_receipts(id),
  version int not null,
  preset text not null,
  job text not null check(job in ('stage','poster','playback','purge','trash','unlink')),
  target text not null default '' check (target in ('','poster','playback')),
  state text not null default 'queued' check (state in ('queued','running','deleting','failed','done','cancelled')),
  token uuid,
  expires_at timestamptz,
  attempts int not null default 0,
  reason text check (reason in ('blocked','reconnect','failed')),
  updated_at timestamptz not null default now(),
  check ((job='unlink')=(target<>'')),
  primary key(media_id,version,preset,job,target)
);
create index drive_tasks_pending on saitnal_private.drive_tasks(updated_at)
  where state in ('queued','running');

alter table saitnal_private.drive_settings enable row level security;
alter table saitnal_private.drive_receipts enable row level security;
alter table saitnal_private.drive_variants enable row level security;
alter table saitnal_private.drive_tasks enable row level security;
revoke all on saitnal_private.drive_settings,saitnal_private.drive_receipts,
  saitnal_private.drive_variants,saitnal_private.drive_tasks from public,anon,authenticated,service_role;

create function saitnal_private.queue_drive(r saitnal_private.drive_receipts, op text, variant text default '')
returns void language sql set search_path='' as $$
  insert into saitnal_private.drive_tasks as t(media_id,version,preset,job,target)
    values(r.id,r.version,r.preset,op,variant)
    on conflict(media_id,version,preset,job,target) do update
    set state='queued', token=null, expires_at=null, reason=null, updated_at=now()
    where t.state in ('done','failed','cancelled')
$$;

create function saitnal_private.check_drive_album()
returns trigger language plpgsql security definer set search_path='' as $$
declare r saitnal_private.drive_receipts%rowtype;
begin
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

create function saitnal_private.link_drive_album()
returns trigger language plpgsql security definer set search_path='' as $$
declare r saitnal_private.drive_receipts%rowtype;
begin
  update saitnal_private.drive_receipts set linked_at=now(),
    status=case when new.mime like 'video/%' then initial_playback else 'stored' end
    where id=new.id and status='stored' and linked_at is null returning * into r;
  if not found then raise exception 'Drive original already registered'; end if;
  perform saitnal_private.queue_drive(r,'stage');
  if new.thumbnail_path is null then perform saitnal_private.queue_drive(r,'poster'); end if;
  if new.mime like 'video/%' and r.status='preparing' then
    perform saitnal_private.queue_drive(r,'playback');
  end if;
  return null;
end $$;

create function saitnal_private.guard_drive_delete()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from saitnal_private.drive_receipts
      where id=old.id and room=old.couple_id and author=old.author_id and status='deleted') then
    raise exception 'Drive delete requires confirmation' using errcode='42501';
  end if;
  return old;
end $$;

-- A caller who learned the upload UUID must not be able to re-bind it to a
-- different provider or submit an unrelated legacy cleanup for the same ID.
create function saitnal_private.guard_drive_id()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from saitnal_private.drive_receipts where id=new.id) then
    raise exception 'Reserved media ID' using errcode='42501';
  end if;
  return new;
end $$;
create trigger guard_drive_id before insert on public.media
  for each row when (split_part(new.path,'/',3)<>'drive')
  execute function saitnal_private.guard_drive_id();
create trigger guard_drive_cleanup_id before insert on public.media_cleanup
  for each row execute function saitnal_private.guard_drive_id();

-- Restrict existing triggers to the providers they already verify.
drop trigger check_album_files on public.media;
create trigger check_album_files before insert or update of thumbnail_path,duration,width,height,file_size
  on public.media for each row when (split_part(new.path,'/',3) not in ('r2','drive'))
  execute function saitnal_private.check_album_files();
create trigger check_drive_album before insert or update of thumbnail_path,duration,width,height,file_size
  on public.media for each row when (split_part(new.path,'/',3)='drive')
  execute function saitnal_private.check_drive_album();
create trigger link_drive_album after insert on public.media
  for each row when (split_part(new.path,'/',3)='drive')
  execute function saitnal_private.link_drive_album();
drop trigger check_cover_file on public.couples;
create trigger check_cover_file before update of cover_path on public.couples
  for each row when (new.cover_path is not null and old.cover_path is distinct from new.cover_path
    and split_part(new.cover_path,'/',3) not in ('r2','drive'))
  execute function saitnal_private.check_cover_file();
create trigger check_drive_cover before update of cover_path on public.couples
  for each row when (new.cover_path is not null and old.cover_path is distinct from new.cover_path
    and split_part(new.cover_path,'/',3)='drive')
  execute function saitnal_private.check_r2_cover();

drop trigger enqueue_media_delete on public.media;
create trigger enqueue_media_delete after delete on public.media
  for each row when (split_part(old.path,'/',3) not in ('r2','drive'))
  execute function saitnal_private.enqueue_media_delete();
create trigger guard_drive_delete before delete on public.media
  for each row when (split_part(old.path,'/',3)='drive')
  execute function saitnal_private.guard_drive_delete();

create function saitnal_private.drive_view(r saitnal_private.drive_receipts)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id',r.id, 'room',r.room, 'owner',r.author, 'mime',r.mime,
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
        'key',v.object_key,'hash',v.sha256,'bytes',v.bytes,'budgetId',v.budget_id
      )) all_files
      from saitnal_private.drive_variants v
      where v.media_id=r.id and v.version=r.version and v.preset=r.preset
    ) files
  where s.room=r.room
$$;

create function saitnal_private.record_drive_variant(r saitnal_private.drive_receipts, asset_kind text, f jsonb)
returns void language plpgsql set search_path='' as $$
begin
  insert into saitnal_private.drive_variants(media_id,version,preset,kind,object_key,bytes,sha256,budget_id)
    values(r.id,r.version,r.preset,asset_kind,f->>'key',(f->>'bytes')::bigint,f->>'hash',f->>'budgetId');
end $$;

-- This is a two-seat app. Serialize the short state transitions for one
-- pair on the same couples row as profile edits and album registration.
-- Never hold this lock across network requests or conversion.
create function public.drive_assets(action text, input jsonb)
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
  worker boolean := action in ('claim','candidate','purge','complete','fail','recover');
  covered boolean;
begin
  if worker then
    select couple_id into space from saitnal_private.pair;
  else
    space:=saitnal_private.r2_room(actor);
  end if;
  if space is null or action is null then raise exception 'Denied' using errcode='42501'; end if;
  perform 1 from public.couples where id=space for no key update;
  select wonseok_id,yana_id into primary_user,partner from saitnal_private.pair where couple_id=space;
  insert into saitnal_private.drive_settings(room) values(space) on conflict do nothing;
  select * into s from saitnal_private.drive_settings where room=space;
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
    -- An expired conversion lease can be reclaimed. Never replay a destructive
    -- cache purge after an uncertain storage result.
    select t.* into j from saitnal_private.drive_tasks t
      join saitnal_private.drive_receipts d on d.id=t.media_id and d.version=t.version and d.preset=t.preset
      where d.room=space and t.job<>'purge'
        and (t.state='queued' or (t.state='running' and t.expires_at<=now()))
        and not exists(select 1 from saitnal_private.drive_tasks other where other.media_id=t.media_id
          and (other.state='deleting' or (other.state='running' and other.expires_at>now())))
      order by t.updated_at,case t.job when 'stage' then 0 when 'poster' then 1 when 'playback' then 2 else 3 end,
        t.media_id,t.target limit 1 for update of t;
    if not found then return null; end if;
    photo:=j.media_id;
  elsif action='candidate' then
    if not s.connected then return null; end if;
    select d.id into photo from saitnal_private.drive_receipts d
      join public.media m on m.id=d.id and m.couple_id=d.room and m.path=d.path
      join public.couples c on c.id=d.room
      join saitnal_private.drive_variants v on v.media_id=d.id and v.version=d.version
        and v.preset=d.preset and v.kind='playback'
      where d.room=space and d.status='ready' and d.verified_at is not null and d.trashed_at is null
        and coalesce(d.play_until<=now(),true)
        and c.cover_path is distinct from d.path and (m.thumbnail_path is null or c.cover_path is distinct from m.thumbnail_path)
        and not exists(select 1 from public.place_media pm where pm.media_id=d.id and pm.is_cover)
        and not exists(select 1 from saitnal_private.drive_tasks t where t.media_id=d.id
          and (t.state in ('queued','deleting') or (t.state='running' and t.expires_at>now())
            or (t.job='purge' and t.state='failed' and t.updated_at>now()-interval '1 hour')))
      order by m.favorite,d.last_played asc nulls first,d.plays,v.verified_at,d.id
      limit 1 for update of d;
    if not found then return null; end if;
    -- An expired candidate did not reach the destructive transition.
    update saitnal_private.drive_tasks set state='cancelled'
      where media_id=photo and job='purge' and state='running' and expires_at<=now();
    select * into r from saitnal_private.drive_receipts where id=photo;
    perform saitnal_private.queue_drive(r,'purge');
    select * into j from saitnal_private.drive_tasks where media_id=photo and job='purge'
      and version=r.version and preset=r.preset and target='';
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
      or exists(select 1 from saitnal_private.r2_receipts where media_id=photo)
      or exists(select 1 from public.media where id=photo and split_part(path,'/',3)<>'drive') then
      raise exception 'Invalid upload';
    end if;
    insert into saitnal_private.drive_receipts(id,room,author,path,mime,bytes)
      values(photo,space,actor,space::text||'/'||actor::text||'/drive/'||photo::text||'.'||ext,
        input->>'mime',(input->>'size')::bigint)
      on conflict (id) do nothing;
  end if;

  select * into r from saitnal_private.drive_receipts where id=photo and room=space for update;
  if not found and action='known' and photo is not null then return null; end if;
  if not found then raise exception 'Unknown asset' using errcode='42501'; end if;
  covered:=exists(select 1 from public.couples c join public.media m on m.couple_id=c.id
    where c.id=space and m.id=r.id and c.cover_path in (m.path,m.thumbnail_path))
    or exists(select 1 from public.place_media where media_id=r.id and is_cover);

  if action in ('claim','candidate') then
    update saitnal_private.drive_tasks set state='running', token=gen_random_uuid(), attempts=attempts+1,
      updated_at=now(),expires_at=now()+case when j.job='purge' then interval '5 minutes' else interval '2 hours' end
      where media_id=r.id and version=r.version and preset=r.preset and job=j.job and target=j.target
      returning * into j;
    if not found then raise exception 'Stale job'; end if;
    return saitnal_private.drive_view(r)||jsonb_strip_nulls(jsonb_build_object(
      'job',j.job,'token',j.token,'target',nullif(j.target,'')));
  end if;

  if worker then
    select * into j from saitnal_private.drive_tasks
      where media_id=r.id and version=r.version and preset=r.preset and token=(input->>'token')::uuid
        and job=case when action in ('purge','recover') then 'purge' else input->>'job' end
        and ((action='recover' and state='deleting' and expires_at<=now()) or
          (action<>'recover' and state in ('running','deleting') and expires_at>now()))
      for update;
    if not found then raise exception 'Invalid or expired job'; end if;
    -- A maintenance operator reconciles the object and its budget first.
    -- No network delete is ever replayed by the database or the scheduler.
    if action='recover' then
      if not s.connected or r.status<>'ready' or r.drive_id is distinct from (input->>'driveId')
        or r.sha256 is distinct from (input->>'hash') or r.version is distinct from (input->>'version')::int
        or not exists(select 1 from saitnal_private.drive_variants v where v.media_id=r.id
          and v.version=r.version and v.preset=r.preset and v.kind='playback'
          and v.object_key=input->>'key' and v.budget_id=input->>'budgetId'
          and ((input->>'outcome'='present' and v.sha256=input->>'playbackHash'
            and v.bytes=(input->>'playbackBytes')::bigint)
            or (input->>'outcome'='absent' and input->'budgetRemoved'='true'::jsonb))) then
        raise exception 'Unverified recovery';
      end if;
      if input->>'outcome'='present' then
        action:='fail';
        fail_reason:='failed';
      else
        action:='complete';
      end if;
    elsif action='fail' and j.state='deleting' then
      raise exception 'Reconcile deletion before releasing this lease';
    end if;
    if action='purge' then
      -- Caller has just checked the Drive object, not just cached metadata.
      if j.state<>'running' or not s.connected or r.status<>'ready' or covered or r.play_until>now()
        or r.drive_id is distinct from (input->>'driveId') or r.sha256 is distinct from (input->>'hash')
        or r.version is distinct from (input->>'version')::int
        or not exists(select 1 from public.media where id=r.id and path=r.path)
        or not exists(select 1 from saitnal_private.drive_variants
          where media_id=r.id and version=r.version and preset=r.preset and kind='playback') then
        raise exception 'Cannot evict protected playback';
      end if;
      update saitnal_private.drive_tasks set state='deleting',updated_at=now()
        where media_id=r.id and token=j.token;
    elsif action='fail' then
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
          or (input->'file'->>'budgetId') is distinct from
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
      elsif j.job='purge' then
        if j.state<>'deleting' or r.status<>'ready' then raise exception 'Unverified eviction'; end if;
        delete from saitnal_private.drive_variants where media_id=r.id and version=r.version
          and preset=r.preset and kind='playback';
        if not found then raise exception 'Unknown playback'; end if;
        update saitnal_private.drive_receipts set status='evicted' where id=r.id;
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
      if r.mime is distinct from (input->>'mime') or r.bytes is distinct from (input->>'size')::bigint then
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

revoke all on function saitnal_private.queue_drive(saitnal_private.drive_receipts,text,text),
  saitnal_private.guard_drive_id(),
  saitnal_private.check_drive_album(),saitnal_private.link_drive_album(),saitnal_private.guard_drive_delete(),
  saitnal_private.drive_view(saitnal_private.drive_receipts),
  saitnal_private.record_drive_variant(saitnal_private.drive_receipts,text,jsonb),
  public.drive_assets(text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.drive_assets(text,jsonb) to service_role;

commit;

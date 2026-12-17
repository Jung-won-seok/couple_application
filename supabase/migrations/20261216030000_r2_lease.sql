begin;

-- Serialize a legacy original, its multipart session and its poster across
-- API instances and the streaming relay. Never store bearer or signed URLs.
create table saitnal_private.r2_transfer_leases (
  media_id uuid primary key,
  author_id uuid not null,
  lock_id uuid,
  lock_until timestamptz,
  remote_upload text check (length(remote_upload) between 1 and 2048),
  original_plan bigint check (original_plan between 1 and 1073741824),
  poster_plan bigint check (poster_plan between 1 and 52428800),
  original_size bigint check (original_size between 1 and 1073741824),
  poster_size bigint check (poster_size between 1 and 52428800)
);
alter table saitnal_private.r2_transfer_leases enable row level security;
revoke all on saitnal_private.r2_transfer_leases from public, anon, authenticated, service_role;

-- A lease expires after the longest bounded operation (10 min PUT, 25s
-- control calls). Expiry never releases budget or removes any object.
create function public.r2_transfer_lease(item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mid uuid := (item->>'id')::uuid;
  owner_id uuid := (item->>'owner')::uuid;
  operation text := item->>'operation';
  token uuid := (item->>'lease')::uuid;
  s saitnal_private.r2_transfer_leases%rowtype;
begin
  if mid is null or token is null or saitnal_private.r2_room(owner_id) is null
    or public.r2_upload_state(mid, owner_id) = 'denied' then
    return null;
  end if;
  if operation = 'acquire' then
    insert into saitnal_private.r2_transfer_leases(media_id, author_id)
      values (mid, owner_id) on conflict do nothing;
    update saitnal_private.r2_transfer_leases
      set lock_id = token, lock_until = clock_timestamp() + interval '15 minutes'
      where media_id = mid and author_id = owner_id
        and (lock_id is null or lock_id = token or lock_until <= clock_timestamp())
      returning * into s;
    if not found then return null; end if;
    return jsonb_build_object('remote',s.remote_upload,
      'original',s.original_size, 'poster',s.poster_size,
      'originalPlan',s.original_plan, 'posterPlan',s.poster_plan);
  end if;
  select * into s from saitnal_private.r2_transfer_leases
    where media_id = mid and author_id = owner_id and lock_id = token
      and lock_until > clock_timestamp() for update;
  if not found then return null; end if;
  if operation = 'release' then
    update saitnal_private.r2_transfer_leases
      set lock_id = null, lock_until = null where media_id = mid;
  elsif operation = 'multipart' then
    update saitnal_private.r2_transfer_leases
      set remote_upload = item->>'remote' where media_id = mid;
  elsif operation = 'planned' then
    if (item->>'thumbnail')::boolean then
      update saitnal_private.r2_transfer_leases set poster_plan = (item->>'bytes')::bigint
        where media_id = mid and poster_plan is null;
    else
      update saitnal_private.r2_transfer_leases set original_plan = (item->>'bytes')::bigint
        where media_id = mid and original_plan is null;
    end if;
    if not found then return null; end if;
  elsif operation = 'confirmed' then
    -- Only after destination verification and confirmed staging deletion.
    if (item->>'thumbnail')::boolean then
      update saitnal_private.r2_transfer_leases set poster_size = (item->>'bytes')::bigint
        where media_id = mid;
    else
      update saitnal_private.r2_transfer_leases
        set original_size = (item->>'bytes')::bigint, remote_upload = null
        where media_id = mid;
    end if;
  else return null;
  end if;
  return 'true'::jsonb;
end $$;
revoke all on function public.r2_transfer_lease(jsonb) from public, anon, authenticated;
grant execute on function public.r2_transfer_lease(jsonb) to service_role;
commit;

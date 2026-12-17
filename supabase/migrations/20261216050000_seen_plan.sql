-- Independent reads of plans and moments can straddle a commit. Compare both
-- the parent generation and the exact set of moment generations on deletion.
alter table public.plans add column change_token uuid not null default gen_random_uuid();
alter table public.moments add column change_token uuid not null default gen_random_uuid();

create function saitnal_private.renew_change_token() returns trigger
language plpgsql set search_path='' as $$
begin
  new.change_token := gen_random_uuid();
  return new;
end $$;
revoke all on function saitnal_private.renew_change_token() from public, anon, authenticated;
create trigger new_plan_token before insert or update on public.plans
for each row execute function saitnal_private.renew_change_token();
create trigger new_moment_token before insert or update on public.moments
for each row execute function saitnal_private.renew_change_token();

-- Inserts lock the parent before touching a child. The authenticated mutation
-- RPC below also locks parent first for updates and removals. An ON DELETE
-- cascade finds no parent, so it cannot update/recreate a deleted plan.
create function saitnal_private.mark_moment_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'DELETE' then
    update public.plans set change_token=gen_random_uuid()
      where id=old.plan_id and couple_id=old.couple_id;
    return old;
  end if;
  update public.plans set change_token=gen_random_uuid()
    where id=new.plan_id and couple_id=new.couple_id;
  if not found then raise exception 'Plan unavailable' using errcode='23503'; end if;
  return new;
end $$;
revoke all on function saitnal_private.mark_moment_change() from public, anon, authenticated;
create trigger mark_moment_change before insert or update or delete on public.moments
for each row execute function saitnal_private.mark_moment_change();

revoke delete on public.plans from authenticated, anon, public;
revoke update(body) on public.moments from authenticated, anon, public;
revoke update,delete on public.moments from authenticated, anon, public;

create function public.change_my_moment(
  plan_key uuid, moment_key uuid, seen_token uuid, content text
) returns text language plpgsql security definer set search_path='' as $$
declare room uuid := saitnal_private.my_couple(); actor uuid := auth.uid();
begin
  if room is null or actor is null then return 'denied'; end if;
  perform 1 from public.plans where id=plan_key and couple_id=room for update;
  if not found then return 'missing'; end if;
  if content is null then
    delete from public.moments where id=moment_key and plan_id=plan_key
      and author_id=actor and couple_id=room and change_token=seen_token;
    if found then return 'removed'; end if;
  else
    update public.moments set body=content where id=moment_key and plan_id=plan_key
      and author_id=actor and couple_id=room and change_token=seen_token;
    if found then return 'saved'; end if;
  end if;
  return 'changed';
end $$;

create function public.delete_seen_plan(
  plan_key uuid, seen_revision integer, seen_token uuid, seen_moments jsonb
) returns text language plpgsql security definer set search_path='' as $$
declare room uuid := saitnal_private.my_couple(); p public.plans; actual jsonb;
begin
  if room is null or auth.uid() is null then return 'denied'; end if;
  select * into p from public.plans where id=plan_key and couple_id=room for update;
  if not found then return 'missing'; end if;
  if p.revision is distinct from seen_revision or p.change_token is distinct from seen_token then
    return 'changed';
  end if;
  select coalesce(jsonb_object_agg(id::text,change_token),'{}'::jsonb)
    into actual from public.moments where plan_id=plan_key and couple_id=room;
  if actual is distinct from seen_moments then return 'changed'; end if;
  delete from public.plans where id=plan_key and couple_id=room;
  return 'deleted';
end $$;

revoke all on function public.delete_seen_plan(uuid,integer,uuid,jsonb),
  public.change_my_moment(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.delete_seen_plan(uuid,integer,uuid,jsonb),
  public.change_my_moment(uuid,uuid,uuid,text) to authenticated;

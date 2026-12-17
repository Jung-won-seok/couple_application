begin;

-- One optional administrator phone. The private URL is authenticated ciphertext.
-- R2 budget decisions and the in-app alert log never depend on these providers.
create table saitnal_private.storage_phone (
  account text primary key,
  owner_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  sealed text not null check (length(sealed) between 40 and 4096),
  registered timestamptz not null default now()
);
create table saitnal_private.storage_delivery (
  event_id uuid not null references saitnal_private.r2_alerts(id) on delete cascade,
  channel text not null check(channel in ('push','email')),
  primary key (event_id,channel),
  token uuid not null default gen_random_uuid(),
  attempts int not null default 1,
  result text not null default 'sending' check(result in ('sending','retry','sent','failed')),
  retry_at timestamptz not null default now()+interval '5 minutes'
);
alter table saitnal_private.storage_phone enable row level security;
alter table saitnal_private.storage_delivery enable row level security;
revoke all on saitnal_private.storage_phone,saitnal_private.storage_delivery
  from public, anon, authenticated, service_role;

create function public.storage_alerts(operation text, input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  acct text := input->>'account';
  admin_id uuid;
  phone saitnal_private.storage_phone%rowtype;
  notice saitnal_private.r2_alerts%rowtype;
  delivery saitnal_private.storage_delivery%rowtype;
  via text := input->>'channel';
  outcome text := input->>'result';
begin
  select p.wonseok_id into admin_id from saitnal_private.pair p
    join public.members m on m.user_id=p.wonseok_id and m.couple_id=p.couple_id and m.slot=1;
  if admin_id is null or coalesce(length(acct),0) not between 1 and 128 then
    raise exception 'not configured';
  end if;
  if operation in ('status','subscribe','unsubscribe') and
    admin_id is distinct from (input->>'owner')::uuid then
    raise exception 'forbidden';
  end if;
  if operation='subscribe' then
    insert into saitnal_private.storage_phone(account,owner_id,fingerprint,sealed)
      values(acct,admin_id,input->>'fingerprint',input->>'sealed')
      on conflict(account) do update set owner_id=excluded.owner_id,
        fingerprint=excluded.fingerprint,sealed=excluded.sealed,registered=now();
  elsif operation='unsubscribe' then
    delete from saitnal_private.storage_phone where account=acct and owner_id=admin_id;
  end if;
  select * into phone from saitnal_private.storage_phone where account=acct and owner_id=admin_id;
  if operation in ('status','subscribe','unsubscribe') then
    return jsonb_build_object('subscribed',phone.account is not null,'delivery',(
      select coalesce(jsonb_agg(row_to_json(latest)), '[]'::jsonb)
      from (select d.event_id as id,d.channel,
        case when d.result='sending' and d.retry_at<now() then 'failed' else d.result end as result
        from saitnal_private.storage_delivery d
        join saitnal_private.r2_alerts a on a.id=d.event_id
        where a.account=acct order by a.at desc limit 60) latest));
  end if;

  -- Cron-only operations. A unique claim survives a restart and concurrent pollers.
  if operation='claim' and via in ('email','push') then
    if via='push' and phone.account is null then return null; end if;
    perform pg_advisory_xact_lock(hashtextextended('storage-delivery/'||acct||'/'||via,0));
    select a.* into notice from saitnal_private.r2_alerts a
      left join saitnal_private.storage_delivery d on d.event_id=a.id and d.channel=via
      where a.account=acct and a.at>=now()-interval '12 hours'
        and (via='email' or a.at>=phone.registered)
        and (d.event_id is null or
          (d.attempts<3 and d.retry_at<=now() and
           (d.result='retry' or (via='email' and d.result='sending'))))
      order by a.at,a.id limit 1;
    if not found then return null; end if;
    insert into saitnal_private.storage_delivery as d(event_id,channel)
      values(notice.id,via) on conflict(event_id,channel) do update set
        token=gen_random_uuid(),attempts=d.attempts+1,result='sending',
        retry_at=now()+interval '5 minutes' returning * into delivery;
    return jsonb_build_object('id',notice.id,'token',delivery.token,'stage',notice.stage,
      'sealed',case when via='push' then phone.sealed end,
      'fingerprint',case when via='push' then phone.fingerprint end);
  end if;
  if operation='finish' and outcome in ('sent','retry','failed','gone') then
    update saitnal_private.storage_delivery d set result=
      case when outcome='gone' or (outcome='retry' and d.attempts>=3) then 'failed' else outcome end,
      retry_at=now()+interval '5 minutes'
      from saitnal_private.r2_alerts a
      where d.event_id=(input->>'id')::uuid and d.token=(input->>'token')::uuid
        and a.id=d.event_id and a.account=acct and d.channel=via and d.result='sending';
    if not found then return 'false'::jsonb; end if;
    if outcome='gone' and via='push' then
      delete from saitnal_private.storage_phone where account=acct and owner_id=admin_id
        and fingerprint=input->>'fingerprint';
    end if;
    return 'true'::jsonb;
  end if;
  raise exception 'unsupported operation';
end $$;
revoke all on function public.storage_alerts(text,jsonb) from public,anon,authenticated;
grant execute on function public.storage_alerts(text,jsonb) to service_role;
commit;

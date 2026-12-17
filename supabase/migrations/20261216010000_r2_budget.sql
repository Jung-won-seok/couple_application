begin;

-- Every R2 route and worker for a billing account must share this lock.
-- Period rollover archives usage but never drops objects, jobs or reservations.
create table saitnal_private.r2_accounts (
  account text primary key,
  period_start timestamptz,
  period_end timestamptz,
  last_sync timestamptz,
  invalid boolean not null default true,
  peaks bigint[] not null default '{}',
  base_bytes bigint not null default 0 check (base_bytes >= 0),
  tracked bigint not null default 0 check (tracked >= 0),
  reserved bigint not null default 0 check (reserved >= 0),
  in_flight bigint not null default 0 check (in_flight between 0 and reserved),
  a bigint not null default 0 check (a >= 0),
  b bigint not null default 0 check (b >= 0),
  held_a bigint not null default 0 check (held_a >= 0),
  held_b bigint not null default 0 check (held_b >= 0),
  latched boolean not null default false,
  purge boolean not null default false,
  cleared bigint not null default 0,
  categories jsonb not null default '{"poster":0,"playback":0,"temporary":0,"other":0}'
);
create table saitnal_private.r2_periods (
  account text not null, period_start timestamptz not null,
  usage jsonb not null, primary key(account,period_start)
);
create table saitnal_private.r2_holds (
  account text not null, id text not null, category text not null,
  state text not null check (state in ('held','committed','released','removed')),
  bytes bigint not null check (bytes >= 0),
  promised_a bigint not null, promised_b bigint not null,
  left_a bigint not null check (left_a >= 0), left_b bigint not null check (left_b >= 0),
  started boolean not null default false, expires timestamptz not null,
  primary key (account,id)
);
create index r2_expiring on saitnal_private.r2_holds(account,expires) where state='held';
create table saitnal_private.r2_alerts (
  id uuid primary key default gen_random_uuid(),
  account text not null, period_start timestamptz,
  metric text not null, stage text not null, at timestamptz not null, value bigint not null,
  closed_at timestamptz
);
create index r2_history on saitnal_private.r2_alerts(account,at desc);
create unique index r2_active_episode on saitnal_private.r2_alerts(account,metric,stage) where closed_at is null;
-- Only mutations that can be missing from a fresh account snapshot are needed.
create table saitnal_private.r2_recent (
  account text not null, at timestamptz not null,
  a bigint not null, b bigint not null, bytes bigint not null
);
create index r2_recent_account on saitnal_private.r2_recent(account,at);
alter table saitnal_private.r2_accounts enable row level security;
alter table saitnal_private.r2_periods enable row level security;
alter table saitnal_private.r2_holds enable row level security;
alter table saitnal_private.r2_alerts enable row level security;
alter table saitnal_private.r2_recent enable row level security;
revoke all on saitnal_private.r2_accounts,saitnal_private.r2_periods,saitnal_private.r2_holds,
  saitnal_private.r2_alerts,saitnal_private.r2_recent from public,anon,authenticated,service_role;

-- Notify on transitions, not polls. Failure to deliver never authorizes requests.
create function saitnal_private.r2_stage(ac text, ps timestamptz, m text, s text, v bigint, ts timestamptz)
returns void language plpgsql set search_path = '' as $$
begin
  if s is distinct from 'projected' then
    update saitnal_private.r2_alerts set closed_at=ts where account=ac and metric=m
      and closed_at is null and stage <> 'projected'
      and (stage is distinct from s or period_start is distinct from ps);
    if found and s is null then
      insert into saitnal_private.r2_alerts(account,period_start,metric,stage,value,at,closed_at)
        values(ac,ps,m,'recovered',v,ts,ts);
    end if;
  end if;
  if s is not null then
    insert into saitnal_private.r2_alerts(account,period_start,metric,stage,value,at)
      values(ac,ps,m,s,v,ts) on conflict do nothing;
  end if;
end $$;
revoke all on function saitnal_private.r2_stage(text,timestamptz,text,text,bigint,timestamptz)
  from public,anon,authenticated,service_role;

-- Compare the exact integer byte-days, never a rounded GB-month display.
-- Reservations affect today's projected high-water mark and all remaining days.
create function saitnal_private.r2_totals(acc saitnal_private.r2_accounts, ts timestamptz, extra bigint)
returns table(live bigint, accrued bigint, forecast bigint, days int, day_no int)
language sql stable set search_path = '' as $$
  with stats as (
    select acc.base_bytes+acc.tracked+acc.reserved+extra as live,
      coalesce((select sum(x) from unnest(acc.peaks) x),0)::bigint as accrued,
      coalesce((extract(epoch from acc.period_end-acc.period_start)/86400)::int,30) as days
  ), dates as (
    select *,greatest(1,least(days,1+floor(extract(epoch from ts-acc.period_start)/86400)::int)) as n from stats
  )
  select live,accrued,
    accrued+greatest(0,live-coalesce(acc.peaks[n],0))+(days-n)*live,
    days,n from dates
$$;
revoke all on function saitnal_private.r2_totals(saitnal_private.r2_accounts,timestamptz,bigint)
  from public,anon,authenticated,service_role;

-- RPC returns an explicit refusal, rather than raising after inserting an alert.
-- An exception would roll back the very alert and lock we need to preserve.
create function public.r2_budget(operation text,input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  ac text := coalesce(input->>'account','local');
  k text := input->>'id';
  cat text := coalesce(input->>'category','other');
  n bigint := coalesce((input->>'bytes')::bigint,0);
  ra bigint := coalesce((input->>'a')::bigint,0);
  rb bigint := coalesce((input->>'b')::bigint,0);
  extra bigint := 0; da bigint := 0; db bigint := 0;
  used_a bigint := 0; used_b bigint := 0;
  acc saitnal_private.r2_accounts%rowtype;
  h saitnal_private.r2_holds%rowtype;
  ts timestamptz; ps timestamptz; pe timestamptz; measured timestamptz;
  recent record; i int; day_no int; valid boolean; stale boolean;
  corrected boolean := coalesce((input->>'correction')::boolean,false);

  vals bigint[]; limits bigint[]; metric_name text; metrics text[] := array['storage','monthly','forecast','a','b'];
  blocked text[] := '{}'; stage_name text; totals record;
  reason text; projected bigint := 0;
  history jsonb; snap jsonb; observed bigint[];
begin
  if operation='admin' and not exists(
    select from public.members m join saitnal_private.pair p on p.couple_id=m.couple_id
    where m.slot=1 and p.wonseok_id=m.user_id and m.user_id=(input->>'owner')::uuid
  ) then return jsonb_build_object('ok',false,'reason','admin'); end if;

  if operation is null or operation not in ('admin','status','sync','failed','check','reserve','assert','consume','commit','remove','release')
    or length(ac) not between 1 and 128 or cat not in ('poster','playback','temporary','other')
    or least(n,ra,rb)<0 or greatest(n,ra,rb)>100000000000000
    or (operation in ('reserve','assert','commit','remove','release') and coalesce(length(k),0) not between 1 and 512)
    then return jsonb_build_object('ok',false,'reason','reservation'); end if;

  insert into saitnal_private.r2_accounts(account) values(ac) on conflict do nothing;
  select * into strict acc from saitnal_private.r2_accounts where account=ac for update;
  ts := clock_timestamp();
  if k is not null then
    select * into h from saitnal_private.r2_holds where account=ac and id=k;
  end if;

  if operation='failed' then acc.invalid:=true;
  elsif operation='sync' then
    ps := (input->>'periodStart')::timestamptz;
    pe := (input->>'periodEnd')::timestamptz;
    measured := (input->>'at')::timestamptz;
    observed := array(select x::bigint from jsonb_array_elements_text(input->'peaks') x);
    day_no := 1+floor(extract(epoch from measured-ps)/86400)::int;
    valid := input @> '{"verified":true}' and input ?& array['bytes','a','b','peaks']
      and jsonb_typeof(input->'bytes')='number' and jsonb_typeof(input->'a')='number'
      and jsonb_typeof(input->'b')='number' and ps=date_trunc('day',ps) and pe=date_trunc('day',pe)
      and (pe-ps) between interval '28 days' and interval '31 days'
      and ps<=measured and ts<pe and measured between ts-interval '10 minutes' and ts+interval '5 seconds'
      and (acc.last_sync is null or measured>=acc.last_sync)
      and (acc.period_start is null or (ps=acc.period_start and pe=acc.period_end) or ps>=acc.period_end)
      and cardinality(observed)=day_no
      and not exists(select from unnest(observed) x where x is null or x<0 or x>100000000000000)
      and coalesce((input->>'observedReservationBytes')::bigint,0) between 0 and acc.reserved
      and coalesce((input->>'baseline')::bigint,0) between 0 and 100000000000000;
    if valid is true then
      if ps is distinct from acc.period_start then
        if acc.period_start is not null then
          insert into saitnal_private.r2_periods values(ac,acc.period_start,to_jsonb(acc));
          update saitnal_private.r2_alerts set closed_at=ts where account=ac and closed_at is null and stage='projected';
        end if;
        acc.period_start:=ps; acc.period_end:=pe;
        acc.a:=0; acc.b:=0; acc.cleared:=0;
        acc.peaks:='{}';
      end if;
      select coalesce(sum(a),0) as a,coalesce(sum(b),0) as b,coalesce(sum(bytes),0) as bytes
        into recent from saitnal_private.r2_recent where account=ac and at>measured;
      delete from saitnal_private.r2_recent where account=ac and at<=measured;
      acc.a:=greatest(case when corrected then 0 else acc.a end,ra+recent.a);
      acc.b:=greatest(case when corrected then 0 else acc.b end,rb+recent.b);
      if input ? 'baseline' then
        -- Exclusive gateway. The attested baseline includes every untracked
        -- byte in other environments. A provider excess is never ignored.
        acc.base_bytes:=greatest((input->>'baseline')::bigint,n+recent.bytes-acc.tracked-acc.in_flight);
        acc.invalid:=acc.base_bytes>(input->>'baseline')::bigint;
      else
        acc.base_bytes:=greatest(0,n+recent.bytes-acc.tracked-coalesce((input->>'observedReservationBytes')::bigint,0));
        acc.invalid:=false;
      end if;
      for i in 1..day_no loop
        acc.peaks[i]:=greatest(observed[i],case when corrected then 0 else coalesce(acc.peaks[i],0) end);
      end loop;
      if not acc.invalid then acc.last_sync:=measured; end if;
    else acc.invalid:=true;
    end if;
  end if;
  stale:=acc.invalid or acc.last_sync is null or acc.last_sync<ts-interval '10 minutes' or ts>=acc.period_end;
  select * into totals from saitnal_private.r2_totals(acc,ts,0);
  if acc.period_start is not null and ts<acc.period_end then
    -- Preserve high-water marks across cleanup, including temporary overlaps.
    acc.peaks[totals.day_no]:=greatest(coalesce(acc.peaks[totals.day_no],0),acc.base_bytes+acc.tracked+acc.in_flight);
  end if;

  if operation in ('reserve','check','assert','consume') then
    if operation='reserve' then
      if h.state in ('removed','released') or (h.state='committed' and n<h.bytes) then reason:='reservation';
      elsif h.state is distinct from 'committed' then
        extra:=greatest(0,n-coalesce(h.bytes,0));
        da:=greatest(0,ra-coalesce(h.promised_a,0));
        db:=greatest(0,rb-coalesce(h.promised_b,0));
      end if;
    elsif operation='check' then extra:=n; da:=ra; db:=rb;
    else
      if operation='assert' and (h.state is distinct from 'held' or h.expires<=ts or h.bytes<n) then
        reason:='reservation';
      end if;
      if h.state='held' and h.expires>ts then
        used_a:=least(ra,h.left_a); used_b:=least(rb,h.left_b);
      end if;
      da:=ra-used_a; db:=rb-used_b;
      if operation='assert' and ra=0 and rb=0 then
        da:=greatest(0,1-h.left_a);
        db:=greatest(0,coalesce((input->>'checkB')::bigint,0)-h.left_b);
      end if;
    end if;
    select * into totals from saitnal_private.r2_totals(acc,ts,extra);
    if reason is null then
      if stale then reason:='unknown';
      elsif (extra>0 or operation in ('assert','reserve') and n>0) and (acc.latched or totals.live>=9000000000) then
        reason:='storage'; projected:=totals.live;
      elsif (extra>0 or operation in ('assert','reserve') and n>0) and totals.accrued>=9000000000*totals.days then
        reason:='monthly'; projected:=totals.accrued/totals.days;
      elsif (extra>0 or operation in ('assert','reserve') and n>0) and totals.forecast>=9000000000*totals.days then
        reason:='forecast'; projected:=totals.forecast/totals.days;
      elsif (da>0 or ra>0 or operation='assert' and rb=0) and acc.a+acc.held_a+da>=900000 then
        reason:='a'; projected:=acc.a+acc.held_a+da;
      elsif (db>0 or rb>0) and acc.b+acc.held_b+db>=9000000 then
        reason:='b'; projected:=acc.b+acc.held_b+db;
      end if;
    end if;

    if reason is null and operation='reserve' and h.state is distinct from 'committed' then
      acc.reserved:=acc.reserved+extra;
      if h.started then acc.in_flight:=acc.in_flight+extra; end if;
      acc.held_a:=acc.held_a+da; acc.held_b:=acc.held_b+db;
      insert into saitnal_private.r2_holds as x(account,id,category,state,bytes,promised_a,promised_b,left_a,left_b,expires)
        values(ac,k,cat,'held',n,ra,rb,ra,rb,ts+interval '4 hours')
        on conflict(account,id) do update set bytes=x.bytes+extra,
          promised_a=x.promised_a+da,promised_b=x.promised_b+db,
          left_a=x.left_a+da,left_b=x.left_b+db,expires=excluded.expires;
    elsif reason is null and operation in ('consume','assert') and (ra>0 or rb>0) then
      acc.a:=acc.a+ra; acc.b:=acc.b+rb;
      acc.held_a:=acc.held_a-used_a; acc.held_b:=acc.held_b-used_b;
      insert into saitnal_private.r2_recent values(ac,ts,ra,rb,0);
      if h.state='held' then
        if ra>0 and not h.started then acc.in_flight:=acc.in_flight+h.bytes; end if;
        update saitnal_private.r2_holds set left_a=left_a-used_a,left_b=left_b-used_b,
          started=started or ra>0 where account=ac and id=k;
      end if;
    end if;
  elsif operation in ('commit','remove','release') then
    if operation='commit' and (h.state is null or h.state in ('removed','released') or n>h.bytes
       or (h.state='committed' and n<>h.bytes)) then reason:='reservation';
    elsif h.state='held' then
      -- Caller has verified the exact bytes left, or proven complete absence.
      acc.reserved:=acc.reserved-h.bytes; acc.held_a:=acc.held_a-h.left_a; acc.held_b:=acc.held_b-h.left_b;
      if h.started then acc.in_flight:=acc.in_flight-h.bytes; end if;
      if operation='commit' then
        cat:=coalesce(input->>'category',h.category);
        acc.tracked:=acc.tracked+n;
        acc.categories:=jsonb_set(acc.categories,array[cat],to_jsonb((acc.categories->>cat)::bigint+n));
        insert into saitnal_private.r2_recent values(ac,ts,0,0,n);
      end if;
      update saitnal_private.r2_holds set
        state=case operation when 'commit' then 'committed' when 'remove' then 'removed' else 'released' end,
        bytes=case when operation='commit' then n else 0 end,category=cat,left_a=0,left_b=0
        where account=ac and id=k;
    elsif operation='remove' and h.state='committed' then
      acc.tracked:=acc.tracked-h.bytes;
      if h.category='playback' then acc.cleared:=acc.cleared+h.bytes; end if;
      acc.categories:=jsonb_set(acc.categories,array[h.category],to_jsonb((acc.categories->>h.category)::bigint-h.bytes));
      update saitnal_private.r2_holds set state='removed',bytes=0 where account=ac and id=k;
    end if;
    if h.state='held' or operation='remove' and h.state='committed' then
      update saitnal_private.r2_alerts set closed_at=ts where account=ac and stage='projected'
        and closed_at is null and metric in ('storage','forecast');
    end if;
  end if;

  if acc.period_start is not null and ts<acc.period_end then
    acc.peaks[totals.day_no]:=greatest(coalesce(acc.peaks[totals.day_no],0),acc.base_bytes+acc.tracked+acc.in_flight);
  end if;
  select * into totals from saitnal_private.r2_totals(acc,ts,0);
  if totals.live>=9000000000 then acc.latched:=true; end if;
  if acc.base_bytes+acc.tracked>=8000000000 or acc.latched then acc.purge:=true; end if;
  if not stale and totals.live<=7000000000 then acc.latched:=false; acc.purge:=false; end if;

  vals:=array[totals.live,totals.accrued/totals.days,totals.forecast/totals.days,acc.a+acc.held_a,acc.b+acc.held_b];
  limits:=array[10000000000,10000000000,10000000000,1000000,10000000];
  for i in 1..5 loop
    metric_name:=metrics[i];
    stage_name:=null;
    if vals[i]>=limits[i]*9/10 or i=1 and acc.latched then
      stage_name:='blocked'; blocked:=array_append(blocked,metric_name);
    elsif vals[i]>=limits[i]*8/10 then stage_name:='warning'; end if;
    -- Forecast and accrual are views of a single monthly allowance.
    if i<>3 or vals[2]<8000000000 or stage_name='blocked' and vals[2]<9000000000 then
      perform saitnal_private.r2_stage(ac,acc.period_start,metric_name,stage_name,vals[i],ts);
    else
      update saitnal_private.r2_alerts set closed_at=ts where account=ac and metric='forecast'
        and closed_at is null and stage in ('blocked','warning');
    end if;
  end loop;
  if stale then blocked:=array_append(blocked,'unknown'); end if;
  perform saitnal_private.r2_stage(ac,acc.period_start,'unknown',case when stale then 'failure' end,0,ts);
  perform saitnal_private.r2_stage(ac,acc.period_start,'expired',case when exists(
    select from saitnal_private.r2_holds where account=ac and state='held' and expires<=ts
  ) then 'failure' end,acc.reserved,ts);
  if reason=any(metrics) and not reason=any(blocked) then
    perform saitnal_private.r2_stage(ac,acc.period_start,reason,'projected',projected,ts);
  end if;
  update saitnal_private.r2_accounts set
    period_start=acc.period_start,period_end=acc.period_end,last_sync=acc.last_sync,invalid=acc.invalid,
    peaks=acc.peaks,base_bytes=acc.base_bytes,tracked=acc.tracked,reserved=acc.reserved,in_flight=acc.in_flight,
    a=acc.a,b=acc.b,held_a=acc.held_a,held_b=acc.held_b,latched=acc.latched,purge=acc.purge,
    cleared=acc.cleared,categories=acc.categories where account=ac;

  select coalesce(jsonb_agg(to_jsonb(e)),'[]') into history from (
    select id,metric,stage,at,value from saitnal_private.r2_alerts where account=ac order by at desc,id desc limit 30
  ) e;
  snap:=jsonb_build_object('bytes',acc.tracked+acc.base_bytes,'reserved',acc.reserved,
    'monthly',totals.accrued/totals.days,'forecast',totals.forecast/totals.days,
    'a',acc.a,'b',acc.b,'reservedA',acc.held_a,'reservedB',acc.held_b,'clearedBytes',acc.cleared,
    'categories',jsonb_set(acc.categories,'{other}',to_jsonb((acc.categories->>'other')::bigint+acc.base_bytes)),
    'periodStart',acc.period_start,'periodEnd',acc.period_end,'lastSync',acc.last_sync,
    'blocked',to_jsonb(blocked),'stale',stale,
    'staleReason',case when not stale then null when ts>=acc.period_end then 'period'
      when acc.invalid or acc.last_sync is null then 'unverified' else 'expired' end,'purge',acc.purge,'alerts',history);
  return jsonb_build_object('ok',reason is null,'reason',reason,'projected',projected,'snapshot',snap);
end $$;
revoke all on function public.r2_budget(text,jsonb) from public,anon,authenticated;
grant execute on function public.r2_budget(text,jsonb) to service_role;

commit;

begin;

-- Only the Next.js login handler possesses the high-entropy token.
-- The database stores its digest and a fixed number of counters, never a PIN.
create schema if not exists saitnal_login;
revoke all on schema saitnal_login from public;
grant usage on schema saitnal_login to anon, authenticated, service_role;

create table saitnal_login.attempts (
  account text primary key check (account in ('wonseok','yana')),
  token_digest bytea not null,
  started_at timestamptz,
  tries smallint not null default 0 check (tries between 0 and 5)
);
alter table saitnal_login.attempts enable row level security;
revoke all on saitnal_login.attempts from public, anon, authenticated;
grant select, insert on saitnal_login.attempts to service_role;

create function public.setup_saitnal_login(token text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  digest bytea := sha256(convert_to(token, 'UTF8'));
begin
  if token is null or token !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid login service token';
  end if;
  insert into saitnal_login.attempts(account, token_digest)
  values ('wonseok', digest), ('yana', digest)
  on conflict do nothing;
  if (select count(*) from saitnal_login.attempts where token_digest = digest) <> 2 then
    raise exception 'Login service already configured with a different secret';
  end if;
  return true;
end $$;
revoke all on function public.setup_saitnal_login(text) from public, anon, authenticated;
grant execute on function public.setup_saitnal_login(text) to service_role;

create function saitnal_login.attempt(person text, proof text, succeeded boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  cutoff timestamptz := now() - interval '15 minutes';
begin
  if proof is null or proof !~ '^[a-f0-9]{64}$' or succeeded is null then
    return false;
  end if;
  -- A single UPDATE serializes concurrent attempts on this slot, including
  -- requests handled by different serverless instances.
  update saitnal_login.attempts as a
     set tries = case
         when succeeded then 0
         when a.started_at is null or a.started_at <= cutoff then 1
         else a.tries + 1 end,
         started_at = case
         when succeeded then null
         when a.started_at is null or a.started_at <= cutoff then now()
         else a.started_at end
   where a.account = person
     and a.token_digest = sha256(convert_to(proof, 'UTF8'))
     and (succeeded or a.tries < 5 or a.started_at <= cutoff);
  return found;
end $$;
create function public.saitnal_login_attempt(account text, token text, succeeded boolean)
returns boolean language sql security invoker set search_path = '' as $$
  select saitnal_login.attempt(account,token,succeeded)
$$;
revoke all on function saitnal_login.attempt(text,text,boolean),
  public.saitnal_login_attempt(text,text,boolean) from public;
grant execute on function saitnal_login.attempt(text,text,boolean),
  public.saitnal_login_attempt(text,text,boolean) to anon, authenticated;

commit;

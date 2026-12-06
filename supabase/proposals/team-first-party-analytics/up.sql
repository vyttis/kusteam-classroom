-- Canonical: kusteam-classroom. TEAM keeps an identical local test copy.
-- First-party aggregate analytics; no learner identity, IP, URL, prompt or answer.
begin;

create table public.team_analytics_web_events (
  product text not null check (product in ('portal','team','classroom','vault_lt','vault_en','water','music','pazvelk')),
  event_id uuid not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  event_name text not null check (event_name in ('page_view','activity_open')),
  route_key text not null check (route_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  locale text not null check (locale in ('lt','en','unknown')),
  device text not null check (device in ('desktop','mobile','tablet','unknown')),
  referrer_kind text not null check (referrer_kind in ('direct','internal','search','social','other')),
  target_product text not null default '' check (target_product in ('','portal','team','classroom','vault_lt','vault_en','water','music','pazvelk')),
  primary key (product,event_id),
  check ((event_name='page_view' and target_product='') or (event_name='activity_open' and target_product<>''))
);
create index team_analytics_web_received on public.team_analytics_web_events(received_at);

create table public.team_analytics_hourly (
  product text not null,
  bucket timestamptz not null,
  event_name text not null,
  route_key text not null,
  locale text not null,
  device text not null,
  referrer_kind text not null,
  target_product text not null,
  event_count bigint not null check (event_count>0),
  primary key(product,bucket,event_name,route_key,locale,device,referrer_kind,target_product)
);
create index team_analytics_hourly_bucket on public.team_analytics_hourly(bucket);

create table public.team_analytics_source_state (
  product text primary key,
  first_received_at timestamptz not null default now(),
  last_received_at timestamptz not null default now()
);
create table public.team_analytics_rate_windows (
  product text not null,
  bucket timestamptz not null,
  requests integer not null check (requests>0),
  primary key(product,bucket)
);
create table public.team_analytics_exports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  period_from timestamptz not null,
  period_to timestamptz not null check (period_to>period_from),
  dataset_sha256 text not null check (dataset_sha256 ~ '^[a-f0-9]{64}$'),
  dataset jsonb not null check (octet_length(dataset::text)<=1048576)
);
create table public.team_analytics_security_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('auth_failure','access_denied','export_created','source_unavailable')),
  product text not null default 'team' check (product in ('portal','team','classroom','vault_lt','vault_en','water','music','pazvelk')),
  actor_id uuid references auth.users(id) on delete set null,
  export_id uuid references public.team_analytics_exports(id) on delete set null
);
create index team_analytics_security_created on public.team_analytics_security_events(created_at);

alter table public.team_analytics_web_events enable row level security;
alter table public.team_analytics_hourly enable row level security;
alter table public.team_analytics_source_state enable row level security;
alter table public.team_analytics_rate_windows enable row level security;
alter table public.team_analytics_exports enable row level security;
alter table public.team_analytics_security_events enable row level security;
revoke all on public.team_analytics_web_events, public.team_analytics_hourly, public.team_analytics_source_state, public.team_analytics_rate_windows, public.team_analytics_exports, public.team_analytics_security_events from public, anon, authenticated;
grant select,insert,update,delete on public.team_analytics_web_events, public.team_analytics_hourly, public.team_analytics_source_state, public.team_analytics_rate_windows, public.team_analytics_exports, public.team_analytics_security_events to service_role;

create function public.team_analytics_ingest(p_event jsonb) returns text
language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare v_count integer; v_inserted integer; v_product text:=p_event->>'product'; v_time timestamptz;
begin
  if jsonb_typeof(p_event) is distinct from 'object' then raise exception 'invalid_analytics_event' using errcode='22023'; end if;
  if p_event->'schemaVersion' is distinct from '1'::jsonb or p_event->>'environment' is distinct from 'production'
    or not (p_event ?& array['schemaVersion','eventId','product','environment','occurredAt','eventName','routeKey','locale','device','referrerKind'])
    or (select count(*) from jsonb_object_keys(p_event)) not between 10 and 11
    or exists (select 1 from jsonb_object_keys(p_event) k where k not in ('schemaVersion','eventId','product','environment','occurredAt','eventName','routeKey','locale','device','referrerKind','targetProduct'))
    or v_product is null or v_product not in ('portal','team','classroom','vault_lt','vault_en','water','music','pazvelk') then
    raise exception 'invalid_analytics_event' using errcode='22023';
  end if;
  v_time:=(p_event->>'occurredAt')::timestamptz;
  if v_time is null or abs(extract(epoch from (now()-v_time)))>600 then raise exception 'invalid_analytics_time' using errcode='22023'; end if;
  insert into public.team_analytics_rate_windows(product,bucket,requests) values(v_product,date_trunc('minute',now()),1)
  on conflict(product,bucket) do update set requests=team_analytics_rate_windows.requests+1
  returning requests into v_count;
  if v_count>6000 then return 'limited'; end if;
  insert into public.team_analytics_web_events(product,event_id,occurred_at,event_name,route_key,locale,device,referrer_kind,target_product)
  values(v_product,(p_event->>'eventId')::uuid,v_time,p_event->>'eventName',p_event->>'routeKey',p_event->>'locale',p_event->>'device',p_event->>'referrerKind',coalesce(p_event->>'targetProduct',''))
  on conflict(product,event_id) do nothing;
  get diagnostics v_inserted=row_count;
  if v_inserted=0 then return 'duplicate'; end if;
  insert into public.team_analytics_hourly(product,bucket,event_name,route_key,locale,device,referrer_kind,target_product,event_count)
  values(v_product,date_trunc('hour',v_time),p_event->>'eventName',p_event->>'routeKey',p_event->>'locale',p_event->>'device',p_event->>'referrerKind',coalesce(p_event->>'targetProduct',''),1)
  on conflict(product,bucket,event_name,route_key,locale,device,referrer_kind,target_product)
  do update set event_count=team_analytics_hourly.event_count+1;
  insert into public.team_analytics_source_state(product) values(v_product)
  on conflict(product) do update set last_received_at=now();
  return 'accepted';
end $$;

create function public.team_analytics_traffic_report(p_from timestamptz,p_to timestamptz) returns jsonb
language plpgsql stable security invoker set search_path='' set lock_timeout='5s' as $$
declare result jsonb;
begin
  if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '366 days'
    or date_trunc('hour',p_from)<>p_from or date_trunc('hour',p_to)<>p_to then
    raise exception 'invalid_analytics_period' using errcode='22023';
  end if;
  with selected as (select * from public.team_analytics_hourly where bucket>=p_from and bucket<p_to),
  totals as (select product,event_name,sum(event_count) as count from selected group by product,event_name),
  daily as (select product,to_char(bucket at time zone 'Europe/Vilnius','YYYY-MM-DD') as day,event_name,sum(event_count) as count from selected group by product,day,event_name),
  routes as (select product,route_key,sum(event_count) as count from selected where event_name='page_view' group by product,route_key),
  devices as (select product,device,sum(event_count) as count from selected where event_name='page_view' group by product,device),
  locales as (select product,locale,sum(event_count) as count from selected where event_name='page_view' group by product,locale),
  referrers as (select product,referrer_kind,sum(event_count) as count from selected where event_name='page_view' group by product,referrer_kind),
  targets as (select product,target_product,sum(event_count) as count from selected where event_name='activity_open' group by product,target_product)
  select jsonb_build_object(
    'totals',coalesce((select jsonb_agg(to_jsonb(x)) from totals x),'[]'::jsonb),
    'daily',coalesce((select jsonb_agg(to_jsonb(x) order by x.day,x.product) from daily x),'[]'::jsonb),
    'routes',coalesce((select jsonb_agg(to_jsonb(x) order by x.count desc) from routes x),'[]'::jsonb),
    'devices',coalesce((select jsonb_agg(to_jsonb(x)) from devices x),'[]'::jsonb),
    'locales',coalesce((select jsonb_agg(to_jsonb(x)) from locales x),'[]'::jsonb),
    'referrers',coalesce((select jsonb_agg(to_jsonb(x)) from referrers x),'[]'::jsonb),
    'targets',coalesce((select jsonb_agg(to_jsonb(x)) from targets x),'[]'::jsonb),
    'sources',coalesce((select jsonb_agg(to_jsonb(x)) from public.team_analytics_source_state x),'[]'::jsonb)
  ) into result;
  return result;
end $$;

create function public.team_analytics_create_export(p_actor uuid,p_dataset jsonb,p_sha text,p_from timestamptz,p_to timestamptz) returns uuid
language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare result uuid;
begin
  if not exists(select 1 from public.team_members where user_id=p_actor and status='active' and role='superadmin') then
    raise exception 'analytics_forbidden' using errcode='42501';
  end if;
  insert into public.team_analytics_exports(created_by,period_from,period_to,dataset_sha256,dataset)
  values(p_actor,p_from,p_to,p_sha,p_dataset) returning id into result;
  insert into public.team_analytics_security_events(kind,actor_id,export_id) values('export_created',p_actor,result);
  return result;
end $$;

-- Explicit maintenance function; call from the approved existing scheduler/runbook.
-- Proposed defaults are retention policy choices, not a statutory requirement.
create function public.team_analytics_prune() returns jsonb
language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare events_deleted integer; hours_deleted integer; exports_deleted integer;
begin
  delete from public.team_analytics_web_events where received_at<now()-interval '90 days';
  get diagnostics events_deleted=row_count;
  delete from public.team_analytics_hourly where bucket<now()-interval '730 days';
  get diagnostics hours_deleted=row_count;
  delete from public.team_analytics_rate_windows where bucket<now()-interval '2 days';
  delete from public.team_analytics_security_events where created_at<now()-interval '365 days';
  delete from public.team_analytics_exports where created_at<now()-interval '365 days';
  get diagnostics exports_deleted=row_count;
  return jsonb_build_object('events',events_deleted,'hours',hours_deleted,'exports',exports_deleted);
end $$;

revoke all on function public.team_analytics_ingest(jsonb),public.team_analytics_traffic_report(timestamptz,timestamptz),public.team_analytics_create_export(uuid,jsonb,text,timestamptz,timestamptz),public.team_analytics_prune() from public,anon,authenticated;
grant execute on function public.team_analytics_ingest(jsonb),public.team_analytics_traffic_report(timestamptz,timestamptz),public.team_analytics_create_export(uuid,jsonb,text,timestamptz,timestamptz),public.team_analytics_prune() to service_role;
commit;

-- Isolated, synthetic SQL tests. Never run this file against production.
-- Runs after all migrations in scripts/test-db.sh, before other TEAM fixtures.
-- Every fixture and helper is rolled back, so the file is repeatable.
\set ON_ERROR_STOP on
begin;
set local timezone = 'UTC';

create function public.test_analytics_reject(query text, expected_state text) returns void
language plpgsql as $$
begin
  begin
    execute query;
  exception when others then
    if sqlstate = expected_state then return; end if;
    raise;
  end;
  raise exception 'Analytics test expected rejection % for query %', expected_state, query;
end $$;

create function public.test_analytics_event(id uuid, product text default 'classroom') returns jsonb
language sql as $$
  select jsonb_build_object('schemaVersion',1,'eventId',id,'product',product,
    'environment','production','occurredAt',now(),'eventName','page_view',
    'routeKey','home','locale','lt','device','desktop','referrerKind','direct')
$$;
grant execute on function public.test_analytics_reject(text,text),public.test_analytics_event(uuid,text)
  to anon,authenticated,service_role;

-- A browser role, even a CLASSROOM super_admin, has neither table nor RPC grants.
do $$
declare object_name text; signature text; function_row record; role_name text;
begin
  foreach object_name in array array['team_analytics_web_events','team_analytics_hourly',
    'team_analytics_source_state','team_analytics_rate_windows','team_analytics_exports','team_analytics_security_events'] loop
    if not (select relrowsecurity from pg_class where oid=('public.'||object_name)::regclass) then
      raise exception 'RLS missing for %',object_name;
    end if;
    foreach role_name in array array['anon','authenticated'] loop
      if has_table_privilege(role_name,'public.'||object_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
        raise exception 'Unexpected client table grant: % %',role_name,object_name;
      end if;
    end loop;
    if not has_table_privilege('service_role','public.'||object_name,'SELECT') then
      raise exception 'Server read grant missing: %',object_name;
    end if;
    if exists(select 1 from pg_class c, lateral aclexplode(c.relacl) a
      where c.oid=('public.'||object_name)::regclass and a.grantee=0) then
      raise exception 'PUBLIC table grant found: %',object_name;
    end if;
  end loop;
  foreach signature in array array['public.team_analytics_ingest(jsonb)',
    'public.team_analytics_traffic_report(timestamptz,timestamptz)',
    'public.team_analytics_create_export(uuid,jsonb,text,timestamptz,timestamptz)',
    'public.team_analytics_prune()'] loop
    select prosecdef,proconfig,proacl into function_row from pg_proc where oid=signature::regprocedure;
    if function_row.prosecdef or not ('search_path=""'=any(function_row.proconfig)) then
      raise exception 'Analytics RPC must be invoker with empty search path: %',signature;
    end if;
    if exists(select 1 from aclexplode(function_row.proacl) a where a.grantee=0)
      or has_function_privilege('anon',signature,'EXECUTE')
      or has_function_privilege('authenticated',signature,'EXECUTE')
      or not has_function_privilege('service_role',signature,'EXECUTE') then
      raise exception 'Incorrect RPC execution grant: %',signature;
    end if;
  end loop;
end $$;

set local role anon;
select public.test_analytics_reject('select * from public.team_analytics_web_events','42501');
select public.test_analytics_reject('select * from public.team_analytics_exports','42501');
select public.test_analytics_reject($q$select public.team_analytics_ingest('{}')$q$,'42501');
select public.test_analytics_reject($q$select public.team_analytics_traffic_report(now(),now())$q$,'42501');
select public.test_analytics_reject($q$select public.team_analytics_prune()$q$,'42501');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000ad',true);
select public.test_analytics_reject('select * from public.team_analytics_hourly','42501');
select public.test_analytics_reject('select * from public.team_analytics_security_events','42501');
select public.test_analytics_reject($q$select public.team_analytics_ingest('{}')$q$,'42501');
select public.test_analytics_reject($q$select public.team_analytics_traffic_report(now(),now())$q$,'42501');
select public.test_analytics_reject($q$select public.team_analytics_create_export(null,'{}',repeat('a',64),now(),now()+interval '1 hour')$q$,'42501');
reset role;

-- Dedicated TEAM users; CLASSROOM role alone never grants export authorization.
insert into auth.users(id,email,raw_user_meta_data) values
  ('a0000000-0000-4000-8000-000000000001','analytics-admin@example.invalid','{"kusteam_app":"team"}'),
  ('a0000000-0000-4000-8000-000000000002','analytics-staff@example.invalid','{"kusteam_app":"team"}'),
  ('a0000000-0000-4000-8000-000000000003','analytics-classroom@example.invalid','{}');
update public.profiles set role='super_admin',status='active' where id='a0000000-0000-4000-8000-000000000003';
insert into public.team_members(user_id,email,role,status) values
  ('a0000000-0000-4000-8000-000000000001','analytics-admin@example.invalid','superadmin','active'),
  ('a0000000-0000-4000-8000-000000000002','analytics-staff@example.invalid','staff','active');

set local role service_role;

-- Required schema/env keys cannot be bypassed by SQL NULL or an optional target.
select public.test_analytics_reject($q$select public.team_analytics_ingest(null)$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest('[]')$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000001')||'{"schemaVersion":"1"}')$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest((public.test_analytics_event('b0000000-0000-4000-8000-000000000001')-'schemaVersion')||'{"eventName":"activity_open","targetProduct":"water"}')$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest((public.test_analytics_event('b0000000-0000-4000-8000-000000000001')-'environment')||'{"eventName":"activity_open","targetProduct":"water"}')$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000001')||'{"environment":"test"}')$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000001')||'{"answer":"never accepted"}')$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000001')||jsonb_build_object('occurredAt',now()-interval '11 minutes'))$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000001')||'{"routeKey":"/play/SECRET"}')$q$,'23514');
select public.test_analytics_reject($q$select public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000001')||'{"eventName":"activity_open"}')$q$,'23514');

-- Deduplication is product scoped; each accepted event increments its rollup once.
do $$
declare event jsonb:=public.test_analytics_event('b0000000-0000-4000-8000-000000000001'); report jsonb;
begin
  if public.team_analytics_ingest(event)<>'accepted' then raise exception 'First event not accepted'; end if;
  if public.team_analytics_ingest(event)<>'duplicate' then raise exception 'Duplicate event not deduplicated'; end if;
  if public.team_analytics_ingest(event||'{"product":"portal","eventName":"activity_open","targetProduct":"classroom"}')<>'accepted' then
    raise exception 'Distinct product event not accepted';
  end if;
  perform public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000002')||'{"locale":"en","device":"mobile","referrerKind":"search"}');
  if (select count(*) from public.team_analytics_web_events)<>3
    or (select sum(event_count) from public.team_analytics_hourly where product='classroom')<>2 then
    raise exception 'Deduplication changed raw/aggregate counts';
  end if;
  if (select count(*) from public.team_analytics_source_state)<>2 then raise exception 'Source coverage missing'; end if;
  report:=public.team_analytics_traffic_report(date_trunc('hour',now()),date_trunc('hour',now())+interval '1 hour');
  if not (report->'totals' @> '[{"product":"classroom","event_name":"page_view","count":2}]'::jsonb)
    or not (report->'targets' @> '[{"product":"portal","target_product":"classroom","count":1}]'::jsonb)
    or not (report->'devices' @> '[{"product":"classroom","device":"mobile","count":1}]'::jsonb)
    or not (report->'locales' @> '[{"product":"classroom","locale":"en","count":1}]'::jsonb) then
    raise exception 'Traffic report categories are incorrect';
  end if;
  if report::text like '%b0000000-%' or report::text like '%event_id%' then raise exception 'Traffic report exposed event identity'; end if;
end $$;

-- Hour boundaries are half-open; daily display uses Europe/Vilnius, including DST.
insert into public.team_analytics_hourly(product,bucket,event_name,route_key,locale,device,referrer_kind,target_product,event_count) values
  ('music','2026-03-28 21:00:00+00','page_view','home','lt','desktop','direct','',7),
  ('music','2026-03-28 22:00:00+00','page_view','home','lt','desktop','direct','',8),
  ('music','2026-03-29 21:00:00+00','page_view','home','lt','desktop','direct','',9);
do $$
declare report jsonb:=public.team_analytics_traffic_report('2026-03-28 22:00:00+00','2026-03-29 21:00:00+00');
begin
  if not (report->'totals' @> '[{"product":"music","event_name":"page_view","count":8}]'::jsonb)
    or not (report->'daily' @> '[{"product":"music","day":"2026-03-29","event_name":"page_view","count":8}]'::jsonb) then
    raise exception 'Half-open DST-aware daily report failed';
  end if;
end $$;
select public.test_analytics_reject($q$select public.team_analytics_traffic_report(now(),now())$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_traffic_report('2026-01-01 00:01:00+00','2026-01-02 00:00:00+00')$q$,'22023');
select public.test_analytics_reject($q$select public.team_analytics_traffic_report('2024-01-01 00:00:00+00','2026-01-02 00:00:00+00')$q$,'22023');
delete from public.team_analytics_hourly where product='music';

-- Persistent rate limiting never adds a rejected event or increments its rollup.
insert into public.team_analytics_rate_windows values('water',date_trunc('minute',now()),6000);
do $$
begin
  if public.team_analytics_ingest(public.test_analytics_event('b0000000-0000-4000-8000-000000000003','water'))<>'limited'
    or exists(select 1 from public.team_analytics_web_events where product='water')
    or exists(select 1 from public.team_analytics_hourly where product='water') then
    raise exception 'Rate-limited event was counted';
  end if;
end $$;

-- Server capability is necessary but actor membership is checked again for export.
select public.test_analytics_reject($q$select public.team_analytics_create_export('a0000000-0000-4000-8000-000000000002','{}',repeat('a',64),now(),now()+interval '1 hour')$q$,'42501');
select public.test_analytics_reject($q$select public.team_analytics_create_export('a0000000-0000-4000-8000-000000000003','{}',repeat('a',64),now(),now()+interval '1 hour')$q$,'42501');
select public.test_analytics_reject($q$select public.team_analytics_create_export('a0000000-0000-4000-8000-000000000001','{}','invalid-sha',now(),now()+interval '1 hour')$q$,'23514');
select public.test_analytics_reject($q$select public.team_analytics_create_export('a0000000-0000-4000-8000-000000000001',jsonb_build_object('data',repeat('x',1048576)),repeat('a',64),now(),now()+interval '1 hour')$q$,'23514');
do $$
declare v_export_id uuid;
begin
  if exists(select 1 from public.team_analytics_exports) or exists(select 1 from public.team_analytics_security_events) then
    raise exception 'Rejected export left a partial row/audit entry';
  end if;
  v_export_id:=public.team_analytics_create_export('a0000000-0000-4000-8000-000000000001','{"schemaVersion":1,"metrics":[]}',repeat('a',64),now(),now()+interval '1 hour');
  if (select count(*) from public.team_analytics_exports where id=v_export_id)<>1
    or (select count(*) from public.team_analytics_security_events s where s.export_id=v_export_id and kind='export_created')<>1 then
    raise exception 'Export and audit were not written atomically';
  end if;
end $$;
update public.team_members set status='blocked' where user_id='a0000000-0000-4000-8000-000000000001';
select public.test_analytics_reject($q$select public.team_analytics_create_export('a0000000-0000-4000-8000-000000000001','{}',repeat('a',64),now(),now()+interval '1 hour')$q$,'42501');
update public.team_members set status='active' where user_id='a0000000-0000-4000-8000-000000000001';

-- Retention is explicit: old raw events, hourly aggregates, export/audit rows and
-- rate buckets are pruned, while current data and source start coverage survive.
insert into public.team_analytics_web_events(product,event_id,occurred_at,received_at,event_name,route_key,locale,device,referrer_kind) values
  ('classroom','b0000000-0000-4000-8000-000000000004',now()-interval '91 days',now()-interval '91 days','page_view','home','lt','desktop','direct');
insert into public.team_analytics_hourly values('classroom',date_trunc('hour',now()-interval '731 days'),'page_view','home','lt','desktop','direct','',5);
insert into public.team_analytics_rate_windows values('classroom',date_trunc('minute',now()-interval '3 days'),1);
update public.team_analytics_exports set created_at=now()-interval '366 days';
update public.team_analytics_security_events set created_at=now()-interval '366 days';
select public.team_analytics_create_export('a0000000-0000-4000-8000-000000000001','{}',repeat('b',64),now(),now()+interval '1 hour');
do $$
declare result jsonb:=public.team_analytics_prune();
begin
  if result->>'events'<>'1' or result->>'hours'<>'1' or result->>'exports'<>'1'
    or (select count(*) from public.team_analytics_web_events)<>3
    or (select count(*) from public.team_analytics_exports)<>1
    or (select count(*) from public.team_analytics_security_events)<>1
    or (select count(*) from public.team_analytics_source_state)<>2
    or exists(select 1 from public.team_analytics_rate_windows where bucket<now()-interval '2 days') then
    raise exception 'Analytics retention pruned the wrong records';
  end if;
end $$;
reset role;
rollback;

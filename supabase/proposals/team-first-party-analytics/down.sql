-- Roll back first-party analytics after disabling TEAM writes and every producer.
-- Destructive: collected traffic, saved aggregate exports and analytics audit
-- records are deleted. Export/backup them first if they must be retained.
-- Existing CLASSROOM activities, teams, answers and TEAM memberships are untouched.
begin;
set local lock_timeout = '5s';

drop function public.team_analytics_prune();
drop function public.team_analytics_create_export(uuid,jsonb,text,timestamptz,timestamptz);
drop function public.team_analytics_traffic_report(timestamptz,timestamptz);
drop function public.team_analytics_ingest(jsonb);
drop table public.team_analytics_security_events;
drop table public.team_analytics_exports;
drop table public.team_analytics_rate_windows;
drop table public.team_analytics_source_state;
drop table public.team_analytics_hourly;
drop table public.team_analytics_web_events;

commit;

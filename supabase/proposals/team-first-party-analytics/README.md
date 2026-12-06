# First-party KU STEAM analytics storage

Status: applied to production on 2026-12-06 (SQL Editor, once, by Vytis; SHA-256 matched). Collection is not enabled. Record and rollback: `docs/migration-history.md`.

CLASSROOM owns the canonical migration because TEAM shares its Supabase project. TEAM must keep a byte-identical copy for its local tests. The application/source integration is documented in `docs/FIRST-PARTY-ANALYTICS.md`.

| File | Purpose |
| --- | --- |
| `supabase/migrations/20261206150000_team_first_party_analytics.sql` | Canonical migration. |
| `up.sql` | Exact review copy of the canonical migration; apply only one of these copies. |
| `supabase/rollback/20261206150000_team_first_party_analytics.sql` | Canonical destructive rollback. |
| `down.sql` | Exact review copy of the rollback. |
| `test.sql` | Transactional synthetic tests; fixtures and helper functions are rolled back. Local/CI only. |

SHA-256 of `up.sql`: `4628cd04945ffbf48226a4399860b8b250bc99f02fd3b1d8c861bf469eb17bc1`.

SHA-256 of `down.sql`: `bee0765339518f048d2dc6b203a3c8f132286af2ba6a1631c69d7aad67c063e2`.

## Schema and permissions

The migration adds six new tables and four RPCs. It does not modify existing CLASSROOM tables, learning records, role grants, authentication flows or TEAM memberships.

- `team_analytics_web_events`: bounded category events, with `(product,event_id)` deduplication. No visitor identity, IP address, URL, query string, answer or prompt column exists.
- `team_analytics_hourly`: category counts per hour. Reporting uses explicit half-open hour boundaries and Europe/Vilnius calendar dates.
- `team_analytics_source_state`: first/last successfully accepted event receipt for each product. This is coverage metadata, not proof that collection has been uninterrupted.
- `team_analytics_rate_windows`: per-product minute request counts; the ingest RPC accepts at most 6,000 requests per product/minute. Limited and duplicate calls do not increment the traffic rollup.
- `team_analytics_exports`: retained aggregate dataset snapshots, their SHA-256 supplied by the validated server exporter, interval and creating administrator. Maximum JSONB text size is 1 MiB. The database validates the digest shape; the application computes and verifies the digest against its canonical serialization.
- `team_analytics_security_events`: fixed security/export event categories, with optional administrator/export references. Those references are operational audit data, not learner identities, and do not enter the traffic report.

All six tables enable RLS and revoke all privileges from `PUBLIC`, `anon` and `authenticated`. There is no client policy. The service role receives table read/write privileges and the four RPC execution grants. Each RPC is `SECURITY INVOKER`, has an empty `search_path` and a five-second lock timeout. Export creation additionally requires the supplied actor to be an active TEAM `superadmin`; a CLASSROOM `super_admin` role does not satisfy this check. Export and audit insertion are one transaction.

Ingest validates the exact schema version, required/allowed keys, production environment, known product and a ten-minute occurrence-time tolerance. Table constraints validate category values and activity-target consistency. The app gateway separately performs HMAC authentication, strict field types, per-product route allowlisting, payload limits and the browser-origin checks. These server checks remain required even with database constraints.

## Retention

`team_analytics_prune()` removes raw deduplication events older than 90 days, hourly counts older than 730 days, rate buckets older than two days, and export/security records older than 365 days. Source start/last receipt metadata remains so coverage can be described. These are selected operating defaults, not a claim about a statutory retention period.

The migration creates the maintenance RPC but **does not install a scheduler**. TEAM provides its own daily 01:00 UTC handler, `GET /api/cron/analytics-retention`, authenticated by `CRON_SECRET` and independently gated by production environment plus `TEAM_ANALYTICS_MAINTENANCE_ENABLED=true`. Collection can be disabled while maintenance continues. Enable and verify that production configuration before claiming automatic retention is active. The traffic report must identify retention and missing-collection limits; it must not interpret an empty pre-collection period as zero visits.

## Deployment procedure

Follow the existing repository migration procedure: reviewed code and SQL, explicit production approval, a recent backup or saved state, and no active CLASSROOM activities. No production query or migration is run by this proposal.

Preflight queries in SQL Editor are read-only:

```sql
-- The canonical migration must not already be present (expected 0).
select count(*) as existing_tables from pg_class
where relnamespace='public'::regnamespace and relkind in ('r','p')
  and relname in ('team_analytics_web_events','team_analytics_hourly',
    'team_analytics_source_state','team_analytics_rate_windows',
    'team_analytics_exports','team_analytics_security_events');

-- Required earlier schema exists, and the normal quiet-window rule is met.
select to_regclass('public.team_members') is not null as team_schema_exists,
  to_regclass('auth.users') is not null as auth_exists,
  (select count(*) from public.games where status in ('active','paused')) as running_activities;
```

If the new tables already exist, investigate the applied version instead of re-running `up.sql`. Apply the reviewed canonical migration once in SQL Editor. Its `BEGIN`/`COMMIT` wrap all objects; a failure must be rolled back, not followed by fragments from the middle of the file. Verify the SHA before applying.

Postflight queries are also read-only:

```sql
-- Expected: six rows; RLS true, anon/authenticated read false, service read true.
select c.relname,c.relrowsecurity,
  has_table_privilege('anon',c.oid,'SELECT') as anon_read,
  has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_read,
  has_table_privilege('service_role',c.oid,'SELECT') as service_read
from pg_class c where c.relnamespace='public'::regnamespace
  and c.relkind='r' and c.relname like 'team_analytics_%'
order by c.relname;

-- Expected: four rows; definer false, empty search_path, client execution false.
select p.proname,p.prosecdef,p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
  has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute
from pg_proc p where p.pronamespace='public'::regnamespace
  and p.proname like 'team_analytics_%' order by p.proname;
```

Then verify TEAM's superadministrator gate, source availability, a valid signed event, a duplicate event counted once, opt-outs, unavailable source states and export audit. Deploying the SQL alone does not enable any browser collector. Record who applied the migration, actual date/time and results in `docs/migration-history.md` after the production step.

## Rollback

Disable TEAM analytics writes/exports and all producer collectors first. Preserve any analytics data that must be retained, then apply the canonical rollback once in the same quiet window. The rollback removes only the four analytics functions and six analytics tables, without `CASCADE`. Unexpected dependencies therefore stop it rather than silently deleting other objects.

Rollback is destructive for collected analytics and stored exports. Existing activities, student work, teacher/TEAM accounts and roles remain. Reapplying creates empty analytics storage; it does not restore deleted analytics history. This migration must be rolled back before TEAM-001 staff storage because the export RPC depends on TEAM membership. The existing TEAM-001 production rollback guard is preserved.

## Local validation

`scripts/test-db.sh` checks proposal/canonical equality, applies all migrations, compares the Postgres 17 schema fingerprints, runs existing security tests and the synthetic analytics tests, preserves the TEAM-001/TEAM-006 checks, and runs all rollbacks followed by re-application. Analytics tests run again after re-application. The legacy TEAM-001 rollback scenario removes analytics first, then restores it and verifies an unchanged full schema fingerprint.

The two updated fingerprint files are measured from Postgres 17 after verifying that the original migrated schema and original TEAM-006 proposal match their original fingerprints. Their changes describe the six new tables/four RPCs; existing CLASSROOM policies and Realtime publication membership are unchanged.

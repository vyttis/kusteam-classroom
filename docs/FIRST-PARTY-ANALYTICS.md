# CLASSROOM first-party analytics

Status: code merged and deployed with collection off (2026-12-06); database migration applied to production on 2026-12-06 (see `docs/migration-history.md`). No analytics keys or flags are configured, so no data is collected yet.

CLASSROOM contributes numeric activity aggregates to the KU STEAM TEAM analytics hub and, when explicitly enabled in production, sends bounded page-view categories through its own server. It introduces no analytics SDK, dependency, cookie, storage identifier or external analytics provider. The hub is `https://komanda.kusteam.app/analitika?product=classroom`.

## Access and boundaries

- The CLASSROOM administrator navigation shows “Bendra analitika” only to its existing `super_admin` role. TEAM independently checks its active `superadmin` membership. The link does not create membership, grant a new role or share an authentication cookie.
- `GET /api/internal/analytics` requires the dedicated CLASSROOM HMAC secret. Browser cookies, a CLASSROOM administrator role and a caller-supplied role are not authorization for this endpoint.
- The adapter uses the existing server-only service client. It reads only counts, timestamps and the minimal internal keys needed to deduplicate/join records. It never returns those keys, learner answers, reflection texts, names, email addresses, activity codes, session tokens or AI prompts.
- Existing facilitator statistics, answer access, participant authentication, TEAM SSO and RLS rules retain their existing behavior.
- Page views are browser-reported, lossy usage signals. They are not unique visitors, attended lessons, individual participants or evidence of learning.

## Configuration

All variables below are server-only. Configure them in the production deployment environment, then rebuild/redeploy so server-rendered collection flags and the privacy notice match the configuration.

| Variable | Value and purpose |
| --- | --- |
| `KUSTEAM_ANALYTICS_ENABLED` | Exact value `true` enables the aggregate endpoint and permits production collection. Unset means disabled. |
| `KUSTEAM_ANALYTICS_KEY` | A randomly generated secret with at least 32 characters, dedicated to CLASSROOM and shared with its TEAM source configuration. Never reuse an authentication/service-role key or expose this value with `NEXT_PUBLIC_`. |
| `KUSTEAM_ANALYTICS_HUB` | Optional; only `https://komanda.kusteam.app` is allowed. A trailing slash is accepted. A different destination disables forwarding. |
| `VERCEL_ENV` | Only `production` permits page-view collection. `preview` and `development` cannot be overridden. |
| `KUSTEAM_ANALYTICS_ENVIRONMENT` | For hosting without `VERCEL_ENV` only: exact value `production` permits collection. Otherwise traffic is treated as test traffic and omitted. |

The aggregate endpoint can be enabled in an isolated test environment with synthetic data. Production hub sources must point to production endpoints. Do not copy production keys to a public preview. The page-view endpoint returns `204` without forwarding when disabled, in a non-production environment, or for a DNT/GPC opt-out.

## Aggregate request contract

Request: `GET /api/internal/analytics?from=<UTC ISO>&to=<UTC ISO>`. Timestamps use the exact form `2026-12-01T00:00:00.000Z`; the interval is `[from,to)` and at most 366 days. Missing, duplicate, extra, invalid or reversed parameters are rejected. The hub converts its Europe/Vilnius date selections to UTC; the source preserves the received period.

Headers are `x-kusteam-product: classroom`, `x-kusteam-timestamp` (Unix seconds), and `x-kusteam-signature` (lowercase hexadecimal HMAC-SHA256). The signing input is:

```text
v1\n<product>\n<timestamp>\n<METHOD>\n<pathname+search>\n<sha256(rawBody)>
```

The GET body is empty. The verifier binds the method, exact encoded query, product and body; accepts at most 300 seconds of clock skew; and compares signatures in constant time. Responses use `Cache-Control: private, no-store`. Disabled/missing configuration returns `503`, missing/bad signatures `401`, and invalid periods `400`. Raw database errors are never returned.

`lib/analytics/contract.ts` and `transport.ts` are shared protocol v1 copies. Coordinate protocol changes with TEAM and other producers before replacing them.

## What each metric means

Each value carries its unit, basis, availability status and, where needed, a fixed reason code. A read failure or unsupported measurement is `null`, never a fabricated zero. A successful count with no matching records is zero. Ratios with no observed denominator are unavailable.

| Metric | Source and calculation | Basis |
| --- | --- | --- |
| `activities_created` | Games whose `created_at` is in the interval. Creating a draft does not prove that a lesson took place. | Period events |
| `activities_closed` | Games whose recorded `finished_at` is in the interval. | Period events |
| `activities_active` | Current games with status `active` or `paused`, regardless of the selected interval. | Current snapshot |
| `teams_joined` | Teams whose `joined_at` is in the interval. A team is not an individual pupil. | Period events |
| `attempts`, `correct_attempts` | Submissions whose `attempted_at` is in the interval; correct attempts also require `is_correct = true`. | Period events |
| `teams_attempted` | Distinct teams in submissions within the interval. | Period events |
| `reflections` | Count of reflection records created in the interval; no reflection text is read. | Period events |
| `hint_uses` | Recorded `hint_reveals` in the interval. This is the stored reveal record count, not every repeated click on a hint. | Period events |
| `audit_events` | Count of CLASSROOM `admin_audit_log` records in the interval. No audit details or actors are exported. | Period events |
| `facilitators` | Distinct game owners in the created cohort with at least one valid team/task attempt before `to`. This is a local account count; accounts are not linked across products. | Created cohort |
| `teams_completed` | Teams in the created cohort that solved every currently retained task belonging to their game before `to`. Games with no tasks do not qualify. | Created cohort |
| `first_try_rate` | 100 × team/task pairs correct on their first attempt ÷ team/task pairs with at least one attempt. Numerator and denominator are included. | Created cohort |
| `avg_attempts_to_solve` | Sum of attempts through the first correct attempt ÷ solved team/task pairs. Failed pairs and attempts after the first success are excluded. Numerator and denominator are included. | Created cohort |
| `ai_requests` | Distinct recorded `request_id` values in `ai_usage` in the interval, excluding reservation rows. | Period events |
| `ai_input_tokens`, `ai_output_tokens` | Sum of recorded billed-call tokens, including retries, excluding reservation rows. | Period events |
| `ai_cost_usd` | Sum of recorded estimated call costs, including retries, rounded using the source's five-decimal dollar precision. It is not a reconciled provider invoice. | Period events, partial |
| `individual_participations`, `auth_failures`, `access_denied` | Not reliably recorded by the existing CLASSROOM source. Values are unavailable. TEAM's own security counters are separate. | Unavailable |

The created cohort comprises games created in `[from,to)`, their retained teams joined before `to`, their retained tasks created before `to`, and matching submissions before `to`. The coverage note `cohort_outcomes_through_period_end` explicitly distinguishes CLASSROOM's outcome cutoff from products that report a created cohort's current outcomes. Invalid cross-game joins and duplicate submission IDs are ignored. Submission order is timestamp followed by ID to make same-timestamp results deterministic.

These are retrospective queries over retained current records, not an immutable historical reconstruction. Deleted games/teams/submissions cannot be recovered, and deleted or edited tasks can change a later calculation. `history_incomplete` and `cohort_current_structure` make that limitation explicit. The source also has no reliable real-use/test/demo classification; `usage_context_unknown` prevents a claim that all recorded work represents real teaching.

Reads use exact head counts where possible. Row-dependent metrics use keyset pages of 1,000 records, groups of at most 200 IDs and a 50,000-row cap per source group. Exceeding the cap marks the affected metrics unavailable with `source_limit`; it never presents the first page as a complete result. Failed groups do not discard independent successful metrics. Complete failure marks overall coverage unavailable; otherwise CLASSROOM coverage is partial because the source limitations remain.

## Page-view collection

`AnalyticsPageview` observes pathname navigation and maps it locally to a literal category in `lib/analytics/routes.ts`. For example, a participant URL becomes `participant_activity`; the activity code does not leave the browser. Authentication callbacks, password-reset paths, request-token URLs and unknown routes are omitted. Only the page category, document language, broad viewport-size category and broad referrer category are sent. The protocol's `device` field means narrow (`mobile`, below 768 px), medium (`tablet`, below 1,024 px) or wide (`desktop`) viewport; exact dimensions and user-agent strings are not sent. The referrer hostname/path is classified locally, never transmitted.

The browser sends a fresh UUID per recorded navigation, with no persistent visitor ID. It sends JSON to its own `/api/analytics/pageview`, omits credentials and the HTTP referrer, and honors browser DNT/GPC including the legacy window DNT signal. The server requires same-origin metadata, JSON, a bounded 2 KiB body, strict field and route allowlists, and a short in-memory rate limit. It sets product, deployment environment and occurrence time itself.

The server forwards to TEAM's fixed `/api/analytics/ingest` with HMAC authentication, no redirects and a 1.8-second timeout. Delivery failures return `204` so collection cannot break a lesson. Safe warnings contain only the product and, where available, HTTP status. No request payload or exception detail is logged. The temporary per-minute rate key is a keyed digest and is not stored in analytics or sent to TEAM.

The enabled privacy notice explains these categories and the limits of page-view interpretation. Local student/teacher behavior remains usable when telemetry is off or blocked.

## Rollout and rollback

1. Review the shared protocol, TEAM access gate, source registry, canonical SQL and its local database tests together. CLASSROOM is the canonical owner of the shared database migration; TEAM keeps an identical test copy. Production database changes are a separate deployment step under the repository's existing migration procedure.
2. Deploy the application with analytics disabled. Confirm normal teacher, participant and existing administrator flows.
3. Configure the dedicated source secret on CLASSROOM and TEAM, configure the hub source, and enable the desired production collector with a new deployment.
4. As a TEAM superadministrator, verify a known interval against a small synthetic activity. Check unavailable/partial states, current-snapshot labels and the first-attempt/attempts-to-solve denominators. Do not use a real pupil's answers as a test payload.
5. Verify an unsigned aggregate call is `401`, a cross-origin page-view request is rejected, a secret-free browser payload contains only allowed categories, opt-outs emit no event, and a hub delivery failure does not interrupt an activity.
6. To disable the integration, set `KUSTEAM_ANALYTICS_ENABLED=false` and redeploy. The source then returns `503` and page views stop. A hub outage needs no CLASSROOM data rollback. If the central schema must be removed, disable all producers and TEAM writes first and follow the dedicated SQL rollback runbook; the rollback deletes collected analytics data.

## Validation

The scoped Vitest tests cover HMAC binding/expiry, no privileged reads before authentication, strict periods, body/origin/field limits, opt-outs, preview behavior, safe relay failures, source pagination/caps, failed reads, pair-based outcome formulas and retry-inclusive AI costs. Repository gates are `npm run lint`, `npx tsc --noEmit`, `npm test` and `npm run build`; shared schema changes also require `npm run test:db` on Postgres 17, including its schema fingerprint and rollback cycle.

Passing local gates is not evidence that production secrets, the central database migration or source connectivity are configured. Those are verified during the approved deployment.

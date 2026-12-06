/** KU STEAM first-party analytics protocol v1. No browser identity or free text. */
export const PRODUCTS = ["portal", "team", "classroom", "vault_lt", "vault_en", "water", "music", "pazvelk"] as const;
export type ProductId = (typeof PRODUCTS)[number];
export type Period = { from: string; to: string }; // UTC instants, [from, to)
export type Metric = {
  id: string;
  value: number | null;
  unit: "count" | "sessions" | "teams" | "people" | "teachers" | "attempts" | "tokens" | "USD" | "ms" | "seconds" | "percent";
  basis: "current_snapshot" | "period_events" | "created_cohort";
  status: "ok" | "partial" | "unavailable";
  numerator?: number;
  denominator?: number;
  reason?: string; // fixed machine code, never database errors or learner content
};
export type AnalyticsSnapshot = {
  schemaVersion: 1;
  product: ProductId;
  generatedAt: string;
  period: Period;
  metrics: Metric[];
  coverage: { status: "complete" | "partial" | "unavailable"; since: string | null; notes: string[] };
};
export type WebEvent = {
  schemaVersion: 1;
  eventId: string;
  product: ProductId;
  environment: "production" | "test";
  occurredAt: string;
  eventName: "page_view" | "activity_open";
  routeKey: string; // app-defined literal, NEVER URL or path with IDs/codes
  locale: "lt" | "en" | "unknown";
  device: "desktop" | "mobile" | "tablet" | "unknown";
  referrerKind: "direct" | "internal" | "search" | "social" | "other";
  targetProduct?: ProductId;
};
export const METRIC_IDS = [
  "activities_created", "activities_active", "activities_closed", "teams_joined", "individual_participations",
  "registered_devices", "facilitators", "unassigned_activities", "attempts", "correct_attempts",
  "teams_attempted", "teams_completed", "reflections", "help_requests", "interventions",
  "rule_versions", "predictions", "linked_predictions", "experiments", "rubric_assessments",
  "v1_submitted", "v1_ready", "v2_submitted", "v2_ready", "ai_requests", "ai_input_tokens", "ai_output_tokens",
  "ai_cost_usd", "ai_reserved_usd", "auth_failures", "access_denied", "audit_events", "hint_uses",
  "activities_with_work", "first_try_rate", "avg_attempts_to_solve", "ai_jobs_failed", "ai_jobs_uncertain",
  "individual_work_started", "individual_work_completed",
  "ai_jobs_created", "research_submissions", "measurement_rechecks", "rubric_scores", "staff_accounts",
] as const;

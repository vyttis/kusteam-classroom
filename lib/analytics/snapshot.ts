import type { SupabaseClient } from "@supabase/supabase-js"
import type { AnalyticsSnapshot, Metric, Period } from "./contract"

/** Read metadata only. Never add names, codes, answers, prompts or session tokens here. */
export const ANALYTICS_FIELDS = {
  games: "id,teacher_id",
  teams: "id,game_id",
  challenges: "id,game_id",
  submissions: "id,team_id,challenge_id,is_correct,attempted_at",
  usage: "id,request_id,input_tokens,output_tokens,cost_usd",
} as const

const PAGE_SIZE = 1000
const ROW_LIMIT = 50_000
const IN_SIZE = 200

interface PageQuery {
  order(column: string, options: { ascending: boolean }): PageQuery
  gt(column: string, value: string | number): PageQuery
  limit(count: number): PromiseLike<{ data: unknown; error: unknown }>
}

class SourceUnavailable extends Error {
  constructor(readonly reason: "source_limit" | "source_read_failed") {
    super(reason)
  }
}

/** Keyset pagination, with a global cap. A partial read is never a full count. */
export async function analyticsRows<T extends { id: string | number }>(
  build: () => unknown,
  cap = ROW_LIMIT,
): Promise<T[]> {
  const rows: T[] = []
  let after: string | number | undefined
  for (;;) {
    let query = (build() as PageQuery).order("id", { ascending: true })
    if (after !== undefined) query = query.gt("id", after)
    const { data, error } = await query.limit(PAGE_SIZE)
    if (error || !Array.isArray(data)) throw new SourceUnavailable("source_read_failed")
    const batch = data as T[]
    if (rows.length + batch.length > cap) throw new SourceUnavailable("source_limit")
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) return rows
    const last = batch.at(-1)?.id
    if (last === undefined || last === after) throw new SourceUnavailable("source_read_failed")
    after = last
  }
}

async function forIds<T extends { id: string }>(ids: string[], build: (ids: string[]) => unknown) {
  const rows: T[] = []
  for (let i = 0; i < ids.length; i += IN_SIZE) {
    rows.push(...await analyticsRows<T>(() => build(ids.slice(i, i + IN_SIZE)), ROW_LIMIT - rows.length))
  }
  return rows
}

export type CohortGame = { id: string; teacher_id: string }
export type CohortTeam = { id: string; game_id: string }
export type CohortChallenge = { id: string; game_id: string }
export type AnalyticsSubmission = {
  id: string; team_id: string; challenge_id: string; is_correct: boolean; attempted_at: string
}

function value(id: string, count: number | null, unit: Metric["unit"], basis: Metric["basis"]): Metric {
  return { id, value: count, unit, basis, status: count === null ? "unavailable" : "ok",
    ...(count === null ? { reason: "no_observations" } : {}) }
}

/** Outcomes before `to` for games created in [from,to); no answer texts needed. */
export function cohortMetrics(
  games: CohortGame[], teams: CohortTeam[], challenges: CohortChallenge[],
  submissions: AnalyticsSubmission[], to: string,
): Metric[] {
  const gameById = new Map(games.map(game => [game.id, game]))
  const teamById = new Map(teams.filter(team => gameById.has(team.game_id)).map(team => [team.id, team]))
  const challengeById = new Map(challenges.filter(challenge => gameById.has(challenge.game_id)).map(challenge => [challenge.id, challenge]))
  const challengeCounts = new Map<string, number>()
  for (const challenge of challengeById.values()) challengeCounts.set(challenge.game_id, (challengeCounts.get(challenge.game_id) ?? 0) + 1)
  const pairs = new Map<string, { attempts: number; solved: boolean; firstCorrect: boolean }>()
  const solvedByTeam = new Map<string, Set<string>>()
  const facilitators = new Set<string>()
  const seen = new Set<string>()
  const cutoff = Date.parse(to)
  const ordered = [...submissions].sort((a, b) => Date.parse(a.attempted_at) - Date.parse(b.attempted_at) || a.id.localeCompare(b.id))
  for (const row of ordered) {
    const team = teamById.get(row.team_id)
    const challenge = challengeById.get(row.challenge_id)
    const time = Date.parse(row.attempted_at)
    if (seen.has(row.id) || !Number.isFinite(time) || time >= cutoff || !team || !challenge || team.game_id !== challenge.game_id) continue
    seen.add(row.id)
    const teacher = gameById.get(team.game_id)?.teacher_id
    if (teacher) facilitators.add(teacher)
    const key = `${row.team_id}:${row.challenge_id}`
    const pair = pairs.get(key) ?? { attempts: 0, solved: false, firstCorrect: row.is_correct }
    if (!pair.solved) {
      pair.attempts++
      pair.solved = row.is_correct
    }
    pairs.set(key, pair)
    if (row.is_correct) {
      const solved = solvedByTeam.get(row.team_id) ?? new Set<string>()
      solved.add(row.challenge_id)
      solvedByTeam.set(row.team_id, solved)
    }
  }
  const firstTry = [...pairs.values()].filter(pair => pair.firstCorrect).length
  const solvers = [...pairs.values()].filter(pair => pair.solved)
  const solverAttempts = solvers.reduce((sum, pair) => sum + pair.attempts, 0)
  const completed = [...teamById.values()].filter(team => {
    const total = challengeCounts.get(team.game_id) ?? 0
    return total > 0 && solvedByTeam.get(team.id)?.size === total
  }).length
  return [
    value("facilitators", facilitators.size, "teachers", "created_cohort"),
    value("teams_completed", completed, "teams", "created_cohort"),
    { ...value("first_try_rate", pairs.size ? firstTry / pairs.size * 100 : null, "percent", "created_cohort"), numerator: firstTry, denominator: pairs.size },
    { ...value("avg_attempts_to_solve", solvers.length ? solverAttempts / solvers.length : null, "attempts", "created_cohort"), numerator: solverAttempts, denominator: solvers.length },
  ]
}

type UsageRow = { id: number; request_id: string; input_tokens: number; output_tokens: number; cost_usd: number | string }
export function usageMetrics(rows: UsageRow[]): Metric[] {
  // Reservation rows are excluded by the source query. Keep every billed call,
  // including retries, and distinguish one teacher request from model calls.
  const distinct = new Map(rows.map(row => [row.id, row]))
  const all = [...distinct.values()]
  if (all.some(row => ![row.input_tokens, row.output_tokens, Number(row.cost_usd)].every(n => Number.isFinite(n) && n >= 0))) {
    throw new SourceUnavailable("source_read_failed")
  }
  return [
    value("ai_requests", new Set(all.map(row => row.request_id)).size, "count", "period_events"),
    value("ai_input_tokens", all.reduce((n, row) => n + row.input_tokens, 0), "tokens", "period_events"),
    value("ai_output_tokens", all.reduce((n, row) => n + row.output_tokens, 0), "tokens", "period_events"),
    { ...value("ai_cost_usd", all.reduce((n, row) => n + Math.round(Number(row.cost_usd) * 100_000), 0) / 100_000, "USD", "period_events"), status: "partial", reason: "cost_estimate" },
  ]
}

async function exactCount(query: PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await query
  if (error || count === null || !Number.isSafeInteger(count) || count < 0) throw new SourceUnavailable("source_read_failed")
  return count
}

const cohortDefinitions: [string, Metric["unit"]][] = [
  ["facilitators", "teachers"], ["teams_completed", "teams"],
  ["first_try_rate", "percent"], ["avg_attempts_to_solve", "attempts"],
]
const usageDefinitions: [string, Metric["unit"]][] = [
  ["ai_requests", "count"], ["ai_input_tokens", "tokens"], ["ai_output_tokens", "tokens"], ["ai_cost_usd", "USD"],
]

export async function loadClassroomSnapshot(admin: SupabaseClient, period: Period, now = new Date()): Promise<AnalyticsSnapshot> {
  const count = (table: string, column: string) => exactCount(admin.from(table).select("id", { count: "exact", head: true }).gte(column, period.from).lt(column, period.to))
  const jobs: { definitions: [string, Metric["unit"]][]; basis: Metric["basis"]; run: () => Promise<Metric[]> }[] = [
    ...([
      ["activities_created", "games", "created_at", "sessions"],
      ["activities_closed", "games", "finished_at", "sessions"],
      ["teams_joined", "teams", "joined_at", "teams"],
      ["attempts", "submissions", "attempted_at", "attempts"],
      ["reflections", "reflections", "created_at", "count"],
      ["hint_uses", "hint_reveals", "revealed_at", "count"],
      ["audit_events", "admin_audit_log", "created_at", "count"],
    ] as [string, string, string, Metric["unit"]][]).map(([id, table, column, unit]) => ({
      definitions: [[id, unit]] as [string, Metric["unit"]][], basis: "period_events" as const,
      run: async () => [value(id, await count(table, column), unit, "period_events")],
    })),
    { definitions: [["activities_active", "sessions"]], basis: "current_snapshot", run: async () => [value("activities_active", await exactCount(admin.from("games").select("id", { count: "exact", head: true }).in("status", ["active", "paused"])), "sessions", "current_snapshot")] },
    { definitions: [["correct_attempts", "attempts"]], basis: "period_events", run: async () => [value("correct_attempts", await exactCount(admin.from("submissions").select("id", { count: "exact", head: true }).eq("is_correct", true).gte("attempted_at", period.from).lt("attempted_at", period.to)), "attempts", "period_events")] },
    { definitions: [["teams_attempted", "teams"]], basis: "period_events", run: async () => {
      const rows = await analyticsRows<{ id: string; team_id: string }>(() => admin.from("submissions").select("id,team_id").gte("attempted_at", period.from).lt("attempted_at", period.to))
      return [value("teams_attempted", new Set(rows.map(row => row.team_id)).size, "teams", "period_events")]
    } },
    { definitions: cohortDefinitions, basis: "created_cohort", run: async () => {
      const games = await analyticsRows<CohortGame>(() => admin.from("games").select(ANALYTICS_FIELDS.games).gte("created_at", period.from).lt("created_at", period.to))
      const ids = games.map(row => row.id)
      const [teams, challenges] = await Promise.all([
        forIds<CohortTeam>(ids, batch => admin.from("teams").select(ANALYTICS_FIELDS.teams).in("game_id", batch).lt("joined_at", period.to)),
        forIds<CohortChallenge>(ids, batch => admin.from("challenges").select(ANALYTICS_FIELDS.challenges).in("game_id", batch).lt("created_at", period.to)),
      ])
      const submissions = await forIds<AnalyticsSubmission>(teams.map(row => row.id), batch => admin.from("submissions").select(ANALYTICS_FIELDS.submissions).in("team_id", batch).lt("attempted_at", period.to))
      return cohortMetrics(games, teams, challenges, submissions, period.to)
    } },
    { definitions: usageDefinitions, basis: "period_events", run: async () => usageMetrics(await analyticsRows<UsageRow>(() => admin.from("ai_usage").select(ANALYTICS_FIELDS.usage).neq("model", "reservation").gte("created_at", period.from).lt("created_at", period.to))) },
  ]
  const results = await Promise.allSettled(jobs.map(job => job.run()))
  const notes = new Set(["usage_context_unknown", "history_incomplete", "cost_estimate", "cohort_current_structure", "cohort_outcomes_through_period_end"])
  const metrics: Metric[] = []
  results.forEach((result, index) => {
    if (result.status === "fulfilled") metrics.push(...result.value)
    else {
      const reason = result.reason instanceof SourceUnavailable ? result.reason.reason : "source_read_failed"
      notes.add(reason)
      for (const [id, unit] of jobs[index].definitions) metrics.push({ id, unit, basis: jobs[index].basis, value: null, status: "unavailable", reason })
    }
  })
  for (const [id, unit] of [["individual_participations", "people"], ["auth_failures", "count"], ["access_denied", "count"]] as const) {
    metrics.push({ id, unit, basis: "period_events", value: null, status: "unavailable", reason: "metric_not_recorded" })
  }
  return {
    schemaVersion: 1, product: "classroom", generatedAt: now.toISOString(), period, metrics,
    coverage: { status: results.every(result => result.status === "rejected") ? "unavailable" : "partial", since: null, notes: [...notes] },
  }
}

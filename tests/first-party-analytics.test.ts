import { afterEach, describe, expect, it, vi } from "vitest"
import { ANALYTICS_FIELDS, analyticsRows, cohortMetrics, loadClassroomSnapshot, usageMetrics } from "@/lib/analytics/snapshot"
import { analyticsConfig } from "@/lib/analytics/config"
import { CLASSROOM_ROUTES, classroomRoute, referrerKind } from "@/lib/analytics/routes"
import { parsePeriod, relayPageview, signHeaders, verifySignedRequest } from "@/lib/analytics/transport"
import type { SupabaseClient } from "@supabase/supabase-js"

const navigation = vi.hoisted(() => ({ pathname: "/play/PRIVATE-CODE/play", last: { current: null as string | null } }))
vi.mock("react", () => ({ useEffect: (effect: () => void) => effect(), useRef: () => navigation.last }))
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }))
import { AnalyticsPageview } from "@/components/shared/analytics-pageview"

const key = "x".repeat(48)
const period = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z" }
const now = Date.parse("2026-12-06T12:00:00.000Z")
const event = { eventId: "e7dadfad-23a5-43ef-b71d-ab35b63e73de", eventName: "page_view", routeKey: "participant_activity", locale: "lt", device: "desktop", referrerKind: "direct" }
const options = { product: "classroom" as const, secret: key, enabled: true, environment: "production" as const, routes: CLASSROOM_ROUTES, now }
const browserRequest = (body: unknown = event, headers: HeadersInit = {}) => new Request("https://pamokos.kusteam.app/api/analytics/pageview", {
  method: "POST", headers: { "content-type": "application/json", origin: "https://pamokos.kusteam.app", ...headers }, body: JSON.stringify(body),
})

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); navigation.last.current = null })

describe("browser collector privacy", () => {
  it.each([[500, "mobile"], [900, "tablet"], [1440, "desktop"]] as const)("reports a coarse %s px category without identity or HTTP referrer", (width, category) => {
    vi.stubGlobal("window", { innerWidth: width })
    vi.stubGlobal("navigator", { doNotTrack: "0", userAgent: "PRIVATE-USER-AGENT" })
    vi.stubGlobal("document", { documentElement: { lang: "lt" }, referrer: "https://www.google.com/search?q=PRIVATE-QUERY" })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetcher)
    AnalyticsPageview({ enabled: true })
    expect(fetcher).toHaveBeenCalledOnce()
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe("/api/analytics/pageview")
    expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" })
    expect(JSON.parse(String(init?.body))).toMatchObject({ eventName: "page_view", routeKey: "participant_activity", locale: "lt", device: category, referrerKind: "search" })
    expect(String(init?.body)).not.toContain("PRIVATE")
    expect(Object.keys(JSON.parse(String(init?.body))).sort()).toEqual(["device", "eventId", "eventName", "locale", "referrerKind", "routeKey"])
  })

  it.each(["disabled", "window-dnt", "navigator-dnt", "gpc"])("does not emit for %s", (choice) => {
    vi.stubGlobal("window", { innerWidth: 1000, doNotTrack: choice === "window-dnt" ? "1" : "0" })
    vi.stubGlobal("navigator", { doNotTrack: choice === "navigator-dnt" ? "1" : "0", globalPrivacyControl: choice === "gpc" })
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal("fetch", fetcher)
    AnalyticsPageview({ enabled: choice !== "disabled" })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe("bounded first-party page views", () => {
  it("forwards only fixed categories with server product/time and a valid signature", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
    expect((await relayPageview(browserRequest(), { ...options, fetcher })).status).toBe(204)
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe("https://komanda.kusteam.app/api/analytics/ingest")
    expect(init).toMatchObject({ cache: "no-store", redirect: "error" })
    const body = String(init!.body)
    expect(JSON.parse(body)).toEqual({ ...event, schemaVersion: 1, product: "classroom", environment: "production", occurredAt: new Date(now).toISOString() })
    expect(verifySignedRequest(new Request(String(url), init), { product: "classroom", secret: key, body, now })).toBe(true)
  })

  it.each([
    [{ ...event, answer: "private answer" }, 400],
    [{ ...event, routeKey: "/play/SECRET" }, 400],
    [{ ...event, product: "vault_en" }, 400],
    [{ ...event, eventId: "a pupil identifier" }, 400],
  ])("rejects payload outside the allowlist", async (body, status) => {
    const fetcher = vi.fn<typeof fetch>()
    expect((await relayPageview(browserRequest(body), { ...options, fetcher })).status).toBe(status)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("rejects cross-origin calls, non-JSON and oversized bodies", async () => {
    const fetcher = vi.fn<typeof fetch>()
    for (const [headers, expected] of [
      [{ origin: "https://example.com" }, 403],
      [{ "content-type": "text/plain" }, 415],
      [{ "content-length": "99999" }, 413],
    ] as const) expect((await relayPageview(browserRequest(event, headers), { ...options, fetcher })).status).toBe(expected)
    expect((await relayPageview(browserRequest({ ...event, data: "x".repeat(3000) }), { ...options, fetcher })).status).toBe(413)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("honours disabled/preview/DNT/GPC and refuses a different hub", async () => {
    const fetcher = vi.fn<typeof fetch>()
    for (const override of [{ enabled: false }, { environment: "test" as const }, { hub: "https://example.com" }]) {
      expect((await relayPageview(browserRequest(), { ...options, ...override, fetcher })).status).toBe(204)
    }
    for (const headers of [{ dnt: "1" }, { "sec-gpc": "1" }] as Record<string, string>[]) expect((await relayPageview(browserRequest(event, headers), { ...options, fetcher })).status).toBe(204)
    expect(fetcher).not.toHaveBeenCalled()
    vi.stubEnv("KUSTEAM_ANALYTICS_ENABLED", "true")
    vi.stubEnv("KUSTEAM_ANALYTICS_KEY", key)
    vi.stubEnv("VERCEL_ENV", "preview")
    vi.stubEnv("KUSTEAM_ANALYTICS_ENVIRONMENT", "production")
    expect(analyticsConfig().trafficEnabled).toBe(false)
  })

  it("keeps collector failure isolated and does not log the body", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("untrusted sensitive detail"))
    const response = await relayPageview(browserRequest(), { ...options, fetcher })
    expect(response.status).toBe(204)
    expect(response.headers.get("cache-control")).toContain("no-store")
    expect(warn.mock.calls).toEqual([["analytics_delivery_failed", { product: "classroom" }]])
  })

  it("normalizes routes and sources before collecting anything", () => {
    expect(classroomRoute("/play/SECRET/play")).toBe("participant_activity")
    expect(classroomRoute("/games/secret-id/analytics")).toBe("activity_analytics")
    expect(classroomRoute("/auth/team/callback")).toBeNull()
    expect(classroomRoute("/prasymas/SECRET")).toBeNull()
    expect(referrerKind("https://kusteam.app/?token=SECRET")).toBe("internal")
    expect(referrerKind("https://kusteam.app.attacker.example/")).toBe("other")
    expect(referrerKind("https://www.google.com/search?q=private")).toBe("search")
  })
})

describe("aggregate request authentication", () => {
  it("binds product, method, period, body and time", () => {
    const url = `https://pamokos.kusteam.app/api/internal/analytics?from=${period.from}&to=${period.to}`
    const headers = signHeaders({ product: "classroom", secret: key, method: "GET", url, now })
    const request = new Request(url, { headers })
    expect(verifySignedRequest(request, { product: "classroom", secret: key, now })).toBe(true)
    expect(verifySignedRequest(request, { product: "music", secret: key, now })).toBe(false)
    expect(verifySignedRequest(request, { product: "classroom", secret: key, now: now + 301000 })).toBe(false)
    expect(verifySignedRequest(new Request(url.replace("12-01", "11-01"), { headers }), { product: "classroom", secret: key, now })).toBe(false)
    expect(verifySignedRequest(new Request(url, { headers, method: "POST" }), { product: "classroom", secret: key, now })).toBe(false)
  })
  it("validates exact half-open UTC period and refuses duplicate filters", () => {
    expect(parsePeriod(`https://host.test/?from=${period.from}&to=${period.to}`)).toEqual(period)
    for (const query of [
      `from=${period.from}&to=${period.to}&from=${period.from}`,
      `from=2026-02-31T00:00:00.000Z&to=${period.to}`,
      `from=${period.to}&to=${period.from}`,
      `from=2024-01-01T00:00:00.000Z&to=${period.to}`,
    ]) expect(() => parsePeriod(`https://host.test/?${query}`)).toThrow()
  })
})

describe("CLASSROOM aggregate definitions", () => {
  const games = [{ id: "g1", teacher_id: "teacher-a" }]
  const teams = [{ id: "t1", game_id: "g1" }, { id: "t2", game_id: "g1" }]
  const challenges = [{ id: "c1", game_id: "g1" }]
  const submission = (id: string, team: string, correct: boolean, at = "2026-12-03T00:00:00.000Z") => ({ id, team_id: team, challenge_id: "c1", is_correct: correct, attempted_at: at })

  it("counts attempts only until each solving team's first success, excluding non-solvers", () => {
    const metrics = cohortMetrics(games, teams, challenges, [
      submission("1", "t1", false), submission("2", "t1", true), submission("3", "t1", true),
      submission("4", "t2", false), submission("5", "t2", false), submission("6", "t2", false),
    ], period.to)
    expect(metrics.find(m => m.id === "avg_attempts_to_solve")).toMatchObject({ value: 2, numerator: 2, denominator: 1 })
    expect(metrics.find(m => m.id === "first_try_rate")).toMatchObject({ value: 0, numerator: 0, denominator: 2 })
    expect(metrics.find(m => m.id === "teams_completed")?.value).toBe(1)
    expect(metrics.find(m => m.id === "facilitators")?.value).toBe(1)
    expect(JSON.stringify(metrics)).not.toContain("teacher-a")
  })

  it("keeps the end exclusive, ignores wrong-game/missing teams and deduplicates rows", () => {
    const row = submission("1", "t1", true)
    const metrics = cohortMetrics(games, [...teams, { id: "foreign", game_id: "g2" }], challenges, [
      row, row, submission("2", "t2", true, period.to), submission("3", "foreign", true), submission("4", "missing", true),
    ], period.to)
    expect(metrics.find(m => m.id === "first_try_rate")).toMatchObject({ value: 100, denominator: 1 })
    expect(metrics.find(m => m.id === "teams_completed")?.value).toBe(1)
    expect(cohortMetrics(games, teams, [], [], period.to).find(m => m.id === "teams_completed")?.value).toBe(0)
    expect(cohortMetrics(games, teams, challenges, [], period.to).find(m => m.id === "first_try_rate")).toMatchObject({ value: null, denominator: 0, status: "unavailable" })
  })

  it("keeps retries in cost while counting a teacher request once", () => {
    const metrics = usageMetrics([
      { id: 1, request_id: "one-action", input_tokens: 30, output_tokens: 10, cost_usd: "0.00006" },
      { id: 2, request_id: "one-action", input_tokens: 20, output_tokens: 3, cost_usd: "0.00004" },
    ])
    expect(metrics.find(m => m.id === "ai_requests")?.value).toBe(1)
    expect(metrics.find(m => m.id === "ai_cost_usd")).toMatchObject({ value: 0.0001, status: "partial", reason: "cost_estimate" })
    expect(metrics.find(m => m.id === "ai_input_tokens")?.value).toBe(50)
  })

  it("allows no content-bearing source columns", () => {
    const fields = Object.values(ANALYTICS_FIELDS).join(",").split(",")
    for (const forbidden of ["answer", "answer_hash", "game_code", "session_token", "email", "full_name", "name", "title", "improvement_text"]) expect(fields).not.toContain(forbidden)
  })

  it("reads past 1000 rows and rejects a cap rather than silently truncating", async () => {
    const data = Array.from({ length: 1001 }, (_, id) => ({ id: id + 1 }))
    function build() {
      let after = 0
      return { order() { return this }, gt(_column: string, id: number) { after = id; return this }, limit(n: number) { return Promise.resolve({ data: data.filter(row => row.id > after).slice(0, n), error: null }) } }
    }
    expect((await analyticsRows(build)).length).toBe(1001)
    await expect(analyticsRows(build, 1000)).rejects.toThrow("source_limit")
  })

  it("source failures produce unknowns rather than false zeroes or raw errors", async () => {
    const error = { message: "private database details" }
    const chain = { select() { return this }, gte() { return this }, lt() { return this }, eq() { return this }, neq() { return this }, in() { return this }, order() { return this }, gt() { return this }, limit() { return this }, then(resolve: (x: unknown) => unknown) { return Promise.resolve(resolve({ data: null, count: null, error })) } }
    const client = { from: () => chain } as unknown as SupabaseClient
    const result = await loadClassroomSnapshot(client, period, new Date(now))
    expect(result.coverage.status).toBe("unavailable")
    expect(result.metrics.every(metric => metric.value === null)).toBe(true)
    expect(JSON.stringify(result)).not.toContain("private database details")
  })
})

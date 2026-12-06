import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { signHeaders } from "@/lib/analytics/transport"

const mocks = vi.hoisted(() => ({ admin: vi.fn(), snapshot: vi.fn() }))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }))
vi.mock("@/lib/analytics/snapshot", () => ({ loadClassroomSnapshot: mocks.snapshot }))
import { GET } from "@/app/api/internal/analytics/route"
import { POST } from "@/app/api/analytics/pageview/route"

const secret = "k".repeat(48)
const url = "https://pamokos.kusteam.app/api/internal/analytics?from=2026-12-01T00:00:00.000Z&to=2026-12-07T00:00:00.000Z"
const signed = (target = url) => new Request(target, { headers: signHeaders({ product: "classroom", secret, method: "GET", url: target }) })

beforeEach(() => { vi.stubEnv("KUSTEAM_ANALYTICS_ENABLED", "true"); vi.stubEnv("KUSTEAM_ANALYTICS_KEY", secret); mocks.admin.mockReturnValue({}); mocks.snapshot.mockResolvedValue({ product: "classroom", metrics: [] }) })
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); vi.restoreAllMocks() })

describe("scoped aggregate endpoint", () => {
  it("never consults the privileged database for an unsigned browser call", async () => {
    const response = await GET(new Request(url, { headers: { cookie: "role=super_admin" } }))
    expect(response.status).toBe(401)
    expect(mocks.admin).not.toHaveBeenCalled()
  })
  it("keeps disabled and invalid-period paths closed", async () => {
    vi.stubEnv("KUSTEAM_ANALYTICS_ENABLED", "false")
    expect((await GET(signed())).status).toBe(503)
    vi.stubEnv("KUSTEAM_ANALYTICS_ENABLED", "true")
    expect((await GET(signed(`${url}&from=2026-12-02T00:00:00.000Z`))).status).toBe(400)
    expect(mocks.admin).not.toHaveBeenCalled()
  })
  it("returns only the aggregate adapter response with private no-store", async () => {
    const response = await GET(signed())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ product: "classroom", metrics: [] })
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    expect(mocks.snapshot).toHaveBeenCalledWith({}, { from: "2026-12-01T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z" })
  })
})

describe("CLASSROOM page-view endpoint wiring", () => {
  it("forwards a production page category and rejects a forged activity-selection event", async () => {
    vi.stubEnv("VERCEL_ENV", "production")
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }))
    const event = { eventId: "c50e8074-8fd1-4ad0-90d1-1ab5351c304e", eventName: "page_view", routeKey: "participant_activity", locale: "lt", device: "desktop", referrerKind: "direct" }
    const request = (body: unknown) => new Request("https://pamokos.kusteam.app/api/analytics/pageview", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://pamokos.kusteam.app" }, body: JSON.stringify(body),
    })
    expect((await POST(request(event))).status).toBe(204)
    expect(fetcher).toHaveBeenCalledOnce()
    const [target, init] = fetcher.mock.calls[0]
    expect(target).toBe("https://komanda.kusteam.app/api/analytics/ingest")
    expect(JSON.parse(String(init?.body))).toMatchObject({ ...event, product: "classroom", environment: "production" })
    expect((await POST(request({ ...event, eventName: "activity_open", targetProduct: "water" }))).status).toBe(400)
    expect(fetcher).toHaveBeenCalledOnce()
  })
})

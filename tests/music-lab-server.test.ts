import { beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

const { admin, client, limiter } = vi.hoisted(() => ({ admin: vi.fn(), client: vi.fn(), limiter: vi.fn() }))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: admin }))
vi.mock("@/lib/supabase/server", () => ({ createClient: client }))
vi.mock("@/lib/ai/rate-limit", () => ({ checkAiRateLimitAsync: limiter }))
import { musicBody, musicRoute, musicState, musicFacilitator, musicTokenHash, checkMusicDatabase } from "@/lib/music-lab/server"

beforeEach(() => { vi.clearAllMocks(); limiter.mockResolvedValue(true) })

describe("Music Lab server boundaries", () => {
  it("refuses a missing or malformed team token before creating an admin client", async () => {
    const missing = await musicRoute(() => musicState(new Request("https://pamokos.kusteam.app/api/music-lab/state?code=ABCDEFGH")))
    expect(missing.status).toBe(401)
    expect(missing.headers.get("cache-control")).toBe("no-store")
    const invalid = await musicRoute(() => musicState(new Request("https://pamokos.kusteam.app/api/music-lab/state?code=ABCDEFGH", { headers: { "x-session-token": "guess" } })))
    expect(invalid.status).toBe(401)
    expect(admin).not.toHaveBeenCalled()
  })

  it("scopes the same bearer token to its activity code", () => {
    const token = "a".repeat(64)
    expect(musicTokenHash("ABCDEFGH", token)).toMatch(/^[a-f0-9]{64}$/)
    expect(musicTokenHash("ABCDEFGH", token)).not.toBe(musicTokenHash("ABCDEFGJ", token))
  })

  it("applies a shared address ceiling before any guessed bearer reaches the database", async () => {
    limiter.mockResolvedValue(false)
    const request = new Request("https://pamokos.kusteam.app/api/music-lab/state?code=ABCDEFGH", { headers: { "x-session-token": "b".repeat(64) } })
    const response = await musicRoute(() => musicState(request))
    expect(response.status).toBe(429)
    expect(limiter.mock.calls[0][0]).toBe("music-participant-ip")
    expect(admin).not.toHaveBeenCalled()
  })

  it("rejects cross-origin cookie mutations before running the action", async () => {
    const action = vi.fn()
    const response = await musicRoute(action, new Request("https://pamokos.kusteam.app/api/music-lab/sessions", { method: "POST", headers: { Origin: "https://evil.example" } }))
    expect(response.status).toBe(403)
    expect(action).not.toHaveBeenCalled()
  })

  it("bounds chunked bodies, handles malformed JSON and returns actionable validation", async () => {
    const schema = z.object({ name: z.string().min(1) }).strict()
    const valid = await musicBody(new Request("https://example.invalid", { method: "POST", body: '{"name":"Komanda"}' }), schema)
    expect(valid).toEqual({ name: "Komanda" })
    const large = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("x".repeat(50_001))); controller.close() } })
    const request = new Request("https://example.invalid", { method: "POST", body: large, duplex: "half" } as RequestInit)
    const oversized = await musicRoute(() => musicBody(request, schema).then(() => new Response()))
    expect(oversized.status).toBe(413)
    const malformed = await musicRoute(() => musicBody(new Request("https://example.invalid", { method: "POST", body: "{" }), schema).then(() => new Response()))
    expect(malformed.status).toBe(400)
  })

  it("checks fresh active account rights rather than trusting a cookie or role alone", async () => {
    const profileQuery = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { status: "blocked", onboarding_completed: true, role: "teacher" }, error: null }) }
    client.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "owner" } }, error: null }) }, rpc: vi.fn().mockResolvedValue({ data: false, error: null }), from: vi.fn().mockReturnValue(profileQuery) })
    const response = await musicRoute(() => musicFacilitator().then(() => new Response()))
    expect(response.status).toBe(403)
  })

  it("identifies a missing migration separately from invalid team credentials", async () => {
    const response = await musicRoute(async () => { checkMusicDatabase({ code: "PGRST202" }); return new Response() })
    expect(response.status).toBe(503)
    expect((await response.json()).code).toBe("setup_required")
  })
})

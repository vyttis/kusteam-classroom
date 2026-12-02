import { describe, expect, it } from "vitest"
import {
  DEFAULT_DRAFT, buildStylePrompt, buildV2StylePrompt, validateExperiment,
  musicDraftSchema, submissionSchema, resultSchema, isSunoUrl, type MusicDraft,
} from "@/lib/music-lab/domain"

const draft = (): MusicDraft => {
  const value = { ...DEFAULT_DRAFT, title: "Šviesa", lyrics: "[Verse 1]\nSninga tyliai ant delnų.\n[Chorus]\nŠviesą nešame kartu.", message: "Dalintis šiluma", instruments: [...DEFAULT_DRAFT.instruments] }
  return { ...value, style_prompt: buildStylePrompt(value) }
}

describe("Music Lab creation and controlled experiment", () => {
  it("creates English musical directions without copying Lithuanian lyrics or the song message", () => {
    const value = draft()
    expect(value.style_prompt).toContain("90 BPM")
    expect(value.style_prompt).toContain("mixed choir")
    expect(value.style_prompt).toContain("piano, Christmas bells")
    expect(value.style_prompt).not.toContain("Sninga")
    expect(value.style_prompt).not.toContain(value.message)
    expect(value.lyrics).toContain("[Chorus]")
  })

  it("rejects an empty verse/chorus template and bounds all submission fields", () => {
    expect(musicDraftSchema.safeParse({ ...draft(), lyrics: DEFAULT_DRAFT.lyrics }).success).toBe(false)
    expect(musicDraftSchema.safeParse({ ...draft(), lyrics: "a".repeat(5001) }).success).toBe(false)
    expect(musicDraftSchema.safeParse({ ...draft(), tempo: 200 }).success).toBe(false)
    expect(musicDraftSchema.safeParse({ ...draft(), instruments: ["piano", "piano"] }).success).toBe(false)
    expect(musicDraftSchema.safeParse({ ...draft(), team_id: "another-team" }).success).toBe(false)
  })

  it("preserves manually edited style choices when changing just tempo in V2", () => {
    const base = { ...draft(), style_prompt: "A quiet choir recorded in a chapel. No drums. Tempo 90 BPM." }
    const next = { ...base, tempo: 120 }
    next.style_prompt = buildV2StylePrompt(base, "tempo", next)
    expect(next.style_prompt.startsWith(base.style_prompt)).toBe(true)
    expect(next.style_prompt).toContain("change only tempo to 120 BPM")
    expect(validateExperiment(base, next, "tempo")).toBeNull()
    expect(validateExperiment(base, { ...next, genre: "pop" }, "tempo")).toBeTruthy()
    expect(validateExperiment(base, { ...next, lyrics: "Different lyrics" }, "tempo")).toBeTruthy()
    expect(validateExperiment(base, { ...next, style_prompt: "Different everything" }, "tempo")).toBeTruthy()
  })

  it("permits a style-only V2 and rejects another parameter hidden in structured settings", () => {
    const base = draft()
    expect(validateExperiment(base, { ...base, style_prompt: "A new style instruction." }, "style_prompt")).toBeNull()
    expect(validateExperiment(base, { ...base, mood: "epic", style_prompt: "A new style instruction." }, "style_prompt")).toBeTruthy()
    expect(validateExperiment(base, base, "style_prompt")).toBeTruthy()
    const reordered = { ...base, instruments: [...base.instruments].reverse() }
    reordered.style_prompt = buildV2StylePrompt(base, "instruments", reordered)
    expect(validateExperiment(base, reordered, "instruments")).toBeTruthy()
  })

  it("requires a hypothesis and one parameter for V2, and leaves room for the derived style", () => {
    const base = draft()
    expect(submissionSchema.safeParse({ code: "ABCDEFGH", version: 2, draft: base, changed_parameter: "tempo", hypothesis: "" }).success).toBe(false)
    expect(submissionSchema.safeParse({ code: "ABCDEFGH", version: 1, draft: base, changed_parameter: "tempo", hypothesis: "" }).success).toBe(false)
    const longBase = { ...base, style_prompt: "x".repeat(2000) }
    const next = { ...longBase, tempo: 120 }
    next.style_prompt = buildV2StylePrompt(longBase, "tempo", next)
    expect(submissionSchema.safeParse({ code: "ABCDEFGH", version: 2, draft: next, changed_parameter: "tempo", hypothesis: "More energy." }).success).toBe(true)
  })
})

describe("Music Lab result links", () => {
  it("accepts SUNO HTTPS links and refuses lookalike domains or executable schemes", () => {
    for (const url of ["https://suno.com/song/123", "https://suno.com/s/abc", "https://www.suno.ai/song/123"]) expect(isSunoUrl(url)).toBe(true)
    for (const url of ["javascript:alert(1)", "http://suno.com/song/123", "https://suno.com.evil.example/song/123", "https://suno.com@evil.example/song/123", "https://user:pass@suno.com/song/123", "https://suno.com:444/song/123", "https://su\nno.com/song/123", "https://suno.com/"]) expect(isSunoUrl(url)).toBe(false)
    expect(resultSchema.safeParse({ status: "ready", suno_url: null }).success).toBe(false)
    expect(resultSchema.safeParse({ status: "generating", suno_url: null }).success).toBe(true)
  })
})

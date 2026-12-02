import { z } from "zod"

export const MUSIC_OPTIONS = {
  genre: ["choral", "pop", "cinematic", "folk", "electronic"],
  vocal: ["mixed_choir", "female", "male", "duet"],
  instruments: ["piano", "acoustic_guitar", "strings", "bells", "synth", "drums", "organ", "kankles"],
  mood: ["hopeful", "joyful", "calm", "nostalgic", "epic"],
} as const

export const CHANGED_PARAMETERS = ["genre", "tempo", "vocal", "instruments", "mood", "instructions", "style_prompt"] as const
export type ChangedParameter = typeof CHANGED_PARAMETERS[number]
export type MusicStatus = "submitted" | "generating" | "ready"

const requiredText = (max: number) => z.string().trim().min(1, "Užpildykite privalomą lauką.").max(max, `Laukas per ilgas (iki ${max} ženklų).`)

export const musicDraftSchema = z.object({
  title: requiredText(120),
  lyrics: requiredText(5000).refine((value) => value.replace(/\[[^\]]*\]/g, "").trim().length >= 10, "Sukurkite giesmės žodžius, nepalikite vien posmų žymų."),
  message: requiredText(500),
  genre: z.enum(MUSIC_OPTIONS.genre),
  tempo: z.number().int().min(50).max(160),
  vocal: z.enum(MUSIC_OPTIONS.vocal),
  instruments: z.array(z.enum(MUSIC_OPTIONS.instruments)).min(1).max(8).refine((v) => new Set(v).size === v.length),
  mood: z.enum(MUSIC_OPTIONS.mood),
  instructions: z.string().trim().max(800),
  style_prompt: requiredText(4000),
}).strict()

export type MusicDraft = z.infer<typeof musicDraftSchema>

export interface MusicSession {
  id: string
  code: string
  title: string
  status: "open" | "closed"
  max_teams: number
  created_at: string
}

export interface MusicTeam {
  id: string
  session_id: string
  name: string
  reflection: string
  created_at: string
}

export interface MusicSubmission extends MusicDraft {
  id: string
  session_id: string
  team_id: string
  version: 1 | 2
  status: MusicStatus
  suno_url: string | null
  changed_parameter: ChangedParameter | null
  hypothesis: string
  created_at: string
  updated_at: string
}

export interface MusicState { session: MusicSession; team: MusicTeam; submissions: MusicSubmission[] }
export interface MusicSnapshot { session: MusicSession; teams: MusicTeam[]; submissions: MusicSubmission[] }

const ENGLISH = {
  choral: "traditional Christmas choral music", pop: "contemporary Christmas pop", cinematic: "cinematic orchestral Christmas music",
  folk: "Lithuanian folk inspired Christmas music", electronic: "experimental electronic Christmas music",
  mixed_choir: "mixed choir", female: "female lead vocal", male: "male lead vocal", duet: "vocal duet",
  piano: "piano", acoustic_guitar: "acoustic guitar", strings: "orchestral strings", bells: "Christmas bells", synth: "synthesizers",
  drums: "drums", organ: "pipe organ", kankles: "Lithuanian kankles zither",
  hopeful: "hopeful", joyful: "joyful", calm: "calm", nostalgic: "nostalgic", epic: "epic",
} as const

/** Local, deterministic assembly. No model call, credentials or lyrics enter the style. */
export function buildStylePrompt(draft: Pick<MusicDraft, "genre" | "tempo" | "vocal" | "instruments" | "mood" | "instructions">): string {
  return [
    `${ENGLISH[draft.genre]}.`,
    `${draft.tempo} BPM.`,
    `${ENGLISH[draft.vocal]}; clear Lithuanian pronunciation.`,
    `Instruments: ${draft.instruments.map((v) => ENGLISH[v]).join(", ")}.`,
    `Mood: ${ENGLISH[draft.mood]}.`,
    "Use the supplied Lithuanian lyrics. Preserve verse and chorus structure.",
    draft.instructions.trim(),
  ].filter(Boolean).join(" ")
}

function overrideValue(draft: MusicDraft, parameter: ChangedParameter): string {
  if (parameter === "tempo") return `${draft.tempo} BPM`
  if (parameter === "instruments") return draft.instruments.map((v) => ENGLISH[v]).join(", ")
  if (parameter === "genre" || parameter === "vocal" || parameter === "mood") return ENGLISH[draft[parameter]]
  return draft.instructions
}

/** The V2 style preserves every custom V1 choice and adds just the selected override. */
export function buildV2StylePrompt(base: MusicDraft, parameter: ChangedParameter, next: MusicDraft): string {
  if (parameter === "style_prompt") return next.style_prompt
  return `${base.style_prompt}\nExperiment override: change only ${parameter} to ${overrideValue(next, parameter)}. Keep all other musical choices unchanged.`
}

function equalParameter(a: MusicDraft, b: MusicDraft, key: keyof MusicDraft): boolean {
  if (key === "instruments") return [...a.instruments].sort().join("|") === [...b.instruments].sort().join("|")
  return a[key] === b[key]
}

/** Returns a user-facing reason when V2 is not a controlled one-parameter experiment. */
export function validateExperiment(base: MusicDraft, next: MusicDraft, parameter: ChangedParameter): string | null {
  for (const key of ["title", "lyrics", "message"] as const) {
    if (!equalParameter(base, next, key)) return "V2 išsaugokite tą patį pavadinimą, tekstą ir žinutę."
  }
  const musical = CHANGED_PARAMETERS.filter((key) => key !== "style_prompt")
  const changed = musical.filter((key) => !equalParameter(base, next, key))
  if (parameter === "style_prompt") {
    if (changed.length || base.style_prompt === next.style_prompt) return "V2 pakeiskite tik pasirinktą parametrą."
  } else {
    if (changed.length !== 1 || changed[0] !== parameter) return "V2 pakeiskite tik vieną pasirinktą parametrą."
    if (next.style_prompt !== buildV2StylePrompt(base, parameter, next)) return "Atnaujinkite V2 Style instrukciją pagal pasirinktą parametrą."
  }
  return null
}

export const DEFAULT_DRAFT: MusicDraft = {
  title: "", lyrics: "[Verse 1]\n\n[Chorus]\n\n[Verse 2]\n", message: "", genre: "choral", tempo: 90,
  vocal: "mixed_choir", instruments: ["piano", "bells"], mood: "hopeful", instructions: "", style_prompt: "",
}

export const codeSchema = z.string().trim().toUpperCase().regex(/^[A-HJ-NP-Z2-9]{8}$/, "Veiklos kodas turi 8 ženklus.")
export const joinSchema = z.object({ code: codeSchema, name: requiredText(40), join_id: z.uuid().optional() }).strict()
export const submissionSchema = z.object({
  code: codeSchema, version: z.union([z.literal(1), z.literal(2)]), draft: musicDraftSchema,
  changed_parameter: z.enum(CHANGED_PARAMETERS).nullable().default(null), hypothesis: z.string().trim().max(600).default(""),
}).strict().superRefine((value, ctx) => {
  if (value.version === 2 && (!value.changed_parameter || !value.hypothesis)) {
    ctx.addIssue({ code: "custom", message: "Pasirinkite vieną keičiamą parametrą ir užrašykite spėjimą." })
  }
  if (value.version === 1 && (value.changed_parameter !== null || value.hypothesis !== "")) {
    ctx.addIssue({ code: "custom", message: "Pirmajai versijai eksperimento parametrų nereikia." })
  }
  if (value.version === 1 && value.draft.style_prompt.length > 2000) {
    ctx.addIssue({ code: "custom", message: "Pirmosios versijos Style instrukcija gali turėti iki 2000 ženklų." })
  }
})

export function isSunoUrl(value: string): boolean {
  try {
    if (/\s/.test(value)) return false
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password && !url.port && ["suno.com", "www.suno.com", "suno.ai", "www.suno.ai"].includes(url.hostname) && url.pathname.length > 1
  } catch { return false }
}

export const resultSchema = z.object({
  status: z.enum(["submitted", "generating", "ready"]),
  suno_url: z.string().trim().max(2000).refine(isSunoUrl, "Įveskite https://suno.com kūrinio nuorodą.").nullable(),
}).strict().refine((v) => v.status !== "ready" || v.suno_url !== null, "Pridėkite SUNO nuorodą prieš pažymėdami kūrinį paruoštu.")

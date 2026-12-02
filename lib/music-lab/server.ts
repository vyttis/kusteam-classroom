import { createHash, createHmac, randomBytes, randomInt } from "node:crypto"
import { NextResponse } from "next/server"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { checkAiRateLimitAsync } from "@/lib/ai/rate-limit"
import { clientKey } from "@/lib/client-address"
import {
  codeSchema, joinSchema, submissionSchema, validateExperiment, resultSchema,
  type MusicSession, type MusicTeam, type MusicSubmission, type MusicDraft,
} from "./domain"

const SESSION_COLUMNS = "id,code,title,status,max_teams,created_at"
const TEAM_COLUMNS = "id,session_id,name,reflection,created_at"
const SUBMISSION_COLUMNS = "id,session_id,team_id,version,draft,changed_parameter,hypothesis,status,suno_url,created_at,updated_at"
type SubmissionRow = Omit<MusicSubmission, keyof MusicDraft> & { draft: MusicDraft }
type DatabaseError = { code?: string; message?: string } | null

export class MusicError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message) }
}

export const musicJson = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } })

export async function musicRoute(action: () => Promise<Response>, request?: Request): Promise<Response> {
  try {
    if (request && request.method !== "GET") {
      const origin = request.headers.get("origin")
      if (origin && origin !== new URL(request.url).origin) throw new MusicError("origin", "Užklausa iš kitos svetainės neleidžiama.", 403)
    }
    return await action()
  } catch (error) {
    if (error instanceof MusicError) return musicJson({ error: error.message, code: error.code }, error.status)
    if (error instanceof z.ZodError) return musicJson({ error: error.issues[0]?.message ?? "Patikrinkite įvestus duomenis.", code: "validation" }, 400)
    // Never log lyrics, bearer tokens, authentication cookies or submitted bodies.
    console.error("Music Lab request failed", error instanceof Error ? error.name : "unknown")
    return musicJson({ error: "Laikinas ryšio sutrikimas. Bandykite dar kartą.", code: "retry" }, 503)
  }
}

/** A bounded stream also protects requests without a Content-Length header. */
export async function musicBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const maxBytes = 50_000
  if (Number(request.headers.get("content-length")) > maxBytes) throw new MusicError("body_too_large", "Užklausa per didelė.", 413)
  if (!request.body) throw new MusicError("validation", "Užklausoje nėra duomenų.")
  const reader = request.body.getReader()
  let bytes = 0
  const chunks: Uint8Array[] = []
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > maxBytes) { await reader.cancel(); throw new MusicError("body_too_large", "Užklausa per didelė.", 413) }
      chunks.push(part.value)
    }
  } finally { reader.releaseLock() }
  const all = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength }
  let body: unknown
  try { body = JSON.parse(new TextDecoder().decode(all)) } catch { throw new MusicError("validation", "Netinkamas užklausos formatas.") }
  return schema.parse(body)
}

export function checkMusicDatabase(error: DatabaseError): void {
  if (!error) return
  if (["42P01", "PGRST202", "PGRST205"].includes(error.code ?? "")) {
    throw new MusicError("setup_required", "Music Lab dar neparuošta. Vedėjas turi užbaigti veiklos įjungimą.", 503)
  }
  const known: Record<string, [string, number]> = {
    music_session_missing: ["Veiklos kodas nerastas. Patikrinkite vedėjo parodytą kodą.", 404],
    music_session_closed: ["Vedėjas užbaigė veiklą. Nauji darbai nebepriimami.", 409],
    music_session_full: ["Visos penkios komandos jau prisijungė. Kreipkitės į vedėją.", 409],
    music_name_taken: ["Šis komandos pavadinimas užimtas. Pasirinkite kitą.", 409],
    music_team_unauthorized: ["Komandos prieiga netinka šiai veiklai. Įveskite veiklos kodą iš naujo.", 401],
    music_already_submitted: ["Ši versija jau pateikta. Atnaujinkite puslapį.", 409],
    music_v1_not_ready: ["Pirmiausia sulaukite pirmosios versijos rezultato.", 409],
    music_invalid_experiment: ["V2 turi keisti tik vieną pasirinktą parametrą.", 400],
  }
  const code = error.message && Object.keys(known).find((key) => error.message?.includes(key))
  if (code) throw new MusicError(code, known[code][0], known[code][1])
  if (error.code === "42501") throw new MusicError("forbidden", "Neturite prieigos prie šios veiklos.", 403)
  throw new MusicError("retry", "Laikinas ryšio sutrikimas. Bandykite dar kartą.", 503)
}

export async function musicFacilitator() {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) throw new MusicError("unauthorized", "Prisijunkite vedėjo paskyra.", 401)
  const [{ data: active, error: activeError }, { data: profile, error: profileError }] = await Promise.all([
    client.rpc("is_active_account"),
    client.from("profiles").select("status,onboarding_completed,role").eq("id", user.id).maybeSingle(),
  ])
  checkMusicDatabase(activeError)
  checkMusicDatabase(profileError)
  if (active !== true || profile?.status !== "active" || (!profile.onboarding_completed && profile.role !== "staff")) {
    throw new MusicError("forbidden", "Reikia aktyvios vedėjo paskyros ir užbaigtos registracijos.", 403)
  }
  return { client, user }
}

export async function musicLimit(request: Request, operation: string, limit = 150, identifier = clientKey(request)) {
  if (!await checkAiRateLimitAsync(`music-${operation}`, identifier, limit, 60_000)) {
    throw new MusicError("rate_limit", "Per daug užklausų. Palaukite minutę.", 429)
  }
}

export function musicTokenHash(code: string, token: string): string {
  return createHash("sha256").update(`music-lab:${code}:${token}`).digest("hex")
}

function requestToken(request: Request): string {
  const token = request.headers.get("x-session-token")
  if (!token || !/^[0-9a-f]{64}$/.test(token)) throw new MusicError("music_team_unauthorized", "Komandos prieiga nerasta. Įveskite veiklos kodą.", 401)
  return token
}

function flattenSubmission(row: SubmissionRow): MusicSubmission {
  return { ...row.draft, id: row.id, session_id: row.session_id, team_id: row.team_id, version: row.version, status: row.status,
    suno_url: row.suno_url, changed_parameter: row.changed_parameter, hypothesis: row.hypothesis, created_at: row.created_at, updated_at: row.updated_at }
}

async function participantContext(request: Request, code: string) {
  const tokenHash = musicTokenHash(code, requestToken(request))
  // Count invalid high-entropy-looking tokens too. A new guessed bearer
  // must not buy a fresh unbounded set of privileged database reads.
  await musicLimit(request, "participant-ip", 1000)
  await musicLimit(request, "participant", 300, `${code}:${tokenHash}`)
  const client = createAdminClient()
  const { data: session, error: sessionError } = await client.from("music_sessions").select(SESSION_COLUMNS).eq("code", code).maybeSingle()
  checkMusicDatabase(sessionError)
  if (!session) throw new MusicError("music_session_missing", "Veiklos kodas nerastas.", 404)
  const { data: team, error: teamError } = await client.from("music_teams").select(TEAM_COLUMNS).eq("session_id", session.id).eq("token_hash", tokenHash).maybeSingle()
  checkMusicDatabase(teamError)
  if (!team) throw new MusicError("music_team_unauthorized", "Komandos prieiga netinka šiai veiklai.", 401)
  return { client, session: session as MusicSession, team: team as MusicTeam, tokenHash }
}

export async function listMusicSessions() {
  const { client, user } = await musicFacilitator()
  const { data, error } = await client.from("music_sessions").select(SESSION_COLUMNS).eq("teacher_id", user.id).order("created_at", { ascending: false }).limit(100)
  checkMusicDatabase(error)
  return musicJson({ sessions: data ?? [] })
}

export async function createMusicSession(request: Request) {
  const { client, user } = await musicFacilitator()
  await musicLimit(request, "create", 30, user.id)
  const { title } = await musicBody(request, z.object({ title: z.string().trim().min(1).max(120) }).strict())
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join("")
    const { data, error } = await client.from("music_sessions").insert({ teacher_id: user.id, title, code }).select(SESSION_COLUMNS).single()
    if (error?.code === "23505") continue
    checkMusicDatabase(error)
    return musicJson({ session: data }, 201)
  }
  throw new MusicError("retry", "Nepavyko sukurti veiklos kodo. Bandykite dar kartą.", 503)
}

export async function musicSnapshot(sessionId: string) {
  z.uuid().parse(sessionId)
  const { client, user } = await musicFacilitator()
  const { data: session, error } = await client.from("music_sessions").select(SESSION_COLUMNS).eq("id", sessionId).eq("teacher_id", user.id).maybeSingle()
  checkMusicDatabase(error)
  if (!session) throw new MusicError("not_found", "Veikla nerasta arba neturite prieigos.", 404)
  const [teams, submissions] = await Promise.all([
    client.from("music_teams").select(TEAM_COLUMNS).eq("session_id", sessionId).order("created_at"),
    client.from("music_submissions").select(SUBMISSION_COLUMNS).eq("session_id", sessionId).order("created_at"),
  ])
  checkMusicDatabase(teams.error)
  checkMusicDatabase(submissions.error)
  return musicJson({ session, teams: teams.data ?? [], submissions: (submissions.data as SubmissionRow[] ?? []).map(flattenSubmission) })
}

export async function changeMusicSession(request: Request, sessionId: string) {
  z.uuid().parse(sessionId)
  const { client, user } = await musicFacilitator()
  const body = await musicBody(request, z.object({ status: z.enum(["open", "closed"]) }).strict())
  const { data, error } = await client.from("music_sessions").update(body).eq("id", sessionId).eq("teacher_id", user.id).select(SESSION_COLUMNS).maybeSingle()
  checkMusicDatabase(error)
  if (!data) throw new MusicError("not_found", "Veikla nerasta arba neturite prieigos.", 404)
  return musicJson({ session: data })
}

export async function updateMusicSubmission(request: Request, submissionId: string) {
  z.uuid().parse(submissionId)
  const { client } = await musicFacilitator()
  const body = await musicBody(request, resultSchema)
  // The RLS predicate follows the submission's own session and owner. No
  // student-supplied session id or facilitator role broadens that scope.
  const { data, error } = await client.from("music_submissions").update(body).eq("id", submissionId).select(SUBMISSION_COLUMNS).maybeSingle()
  checkMusicDatabase(error)
  if (!data) throw new MusicError("not_found", "Kūrinys nerastas arba neturite prieigos.", 404)
  return musicJson({ submission: flattenSubmission(data as SubmissionRow) })
}

export async function joinMusic(request: Request) {
  await musicLimit(request, "join-ip", 150)
  const body = await musicBody(request, joinSchema)
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new MusicError("retry", "Veiklos serveris nepasiekiamas.", 503)
  // A persistent client nonce makes a lost response/retry recoverable;
  // knowing the nonce alone never reveals the server-derived bearer.
  const token = body.join_id
    ? createHmac("sha256", secret).update(`music-join:${body.code}:${body.join_id}`).digest("hex")
    : randomBytes(32).toString("hex")
  const { data, error } = await createAdminClient().rpc("music_join_team", {
    p_code: body.code, p_name: body.name, p_token_hash: musicTokenHash(body.code, token),
  })
  checkMusicDatabase(error)
  return musicJson({ ...data, session_token: token }, 201)
}

export async function musicState(request: Request) {
  const code = codeSchema.parse(new URL(request.url).searchParams.get("code"))
  const { client, session, team } = await participantContext(request, code)
  const { data, error } = await client.from("music_submissions").select(SUBMISSION_COLUMNS).eq("session_id", session.id).eq("team_id", team.id).order("version")
  checkMusicDatabase(error)
  return musicJson({ session, team, submissions: (data as SubmissionRow[] ?? []).map(flattenSubmission) })
}

export async function submitMusic(request: Request) {
  const body = await musicBody(request, submissionSchema)
  const { client, team, tokenHash } = await participantContext(request, body.code)
  if (body.version === 2) {
    const { data: base, error } = await client.from("music_submissions").select(SUBMISSION_COLUMNS).eq("team_id", team.id).eq("version", 1).maybeSingle()
    checkMusicDatabase(error)
    // Readiness is checked atomically by the RPC, after it has replayed any
    // matching V2. A facilitator changing V1's state must not break retry.
    if (!base) throw new MusicError("music_v1_not_ready", "Pirmiausia sulaukite pirmosios versijos rezultato.", 409)
    const reason = validateExperiment((base as SubmissionRow).draft, body.draft, body.changed_parameter!)
    if (reason) throw new MusicError("music_invalid_experiment", reason)
  }
  const { data, error } = await client.rpc("music_submit", {
    p_code: body.code, p_token_hash: tokenHash, p_version: body.version, p_draft: body.draft,
    p_changed_parameter: body.changed_parameter, p_hypothesis: body.hypothesis,
  })
  checkMusicDatabase(error)
  return musicJson({ submission: flattenSubmission(data as SubmissionRow) }, data.replayed ? 200 : 201)
}

export async function reflectMusic(request: Request) {
  const body = await musicBody(request, z.object({ code: codeSchema, reflection: z.string().trim().min(1).max(1200) }).strict())
  const { client, tokenHash } = await participantContext(request, body.code)
  const { data, error } = await client.rpc("music_save_reflection", { p_code: body.code, p_token_hash: tokenHash, p_reflection: body.reflection })
  checkMusicDatabase(error)
  return musicJson({ team: data })
}

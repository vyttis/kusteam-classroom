"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { QRCodeSVG } from "qrcode.react"
import { Check, Headphones, Loader2, Monitor, Plus, RefreshCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { createClient } from "@/lib/supabase/client"
import { realtimeSignedIn } from "@/lib/supabase/realtime-auth"
import { isSunoUrl, type MusicSession, type MusicSnapshot, type MusicStatus, type MusicSubmission, type MusicTeam } from "@/lib/music-lab/domain"
import { CopyButton, Field, LabEyebrow, LabNotice, LanguageSwitch, StatusText, errorText, labRequest, useLabLocale, type LabText } from "./ui"
import { parameterLabel } from "./options"

export function MusicLabSessions() {
  const { locale, chooseLocale, t } = useLabLocale()
  const router = useRouter()
  const [sessions, setSessions] = useState<MusicSession[]>([])
  const [title, setTitle] = useState("Kalėdinių giesmių kūryba")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try { setSessions((await labRequest<{ sessions: MusicSession[] }>("/api/music-lab/sessions")).sessions); setError(null) }
    catch (failure) { setError(errorText(failure)) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  async function createSession(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(null)
    try {
      const { session } = await labRequest<{ session: MusicSession }>("/api/music-lab/sessions", { method: "POST", body: JSON.stringify({ title: title.trim() }) })
      router.push(`/music-lab/${session.id}`)
    } catch (failure) { setError(errorText(failure)); setBusy(false) }
  }

  return <div lang={locale} className="space-y-8">
    <header className="flex flex-wrap items-start justify-between gap-5"><div><LabEyebrow /><h1 className="text-3xl text-steam-dark sm:text-4xl">{t("Kalėdinių giesmių kūryba", "Christmas carol creation")}</h1><p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">{t("Sukurkite sesiją 5 komandoms. Komandos ruošia tekstą ir muzikos instrukciją, o jūs generuojate kūrinius savo SUNO paskyroje.", "Create a session for 5 teams. Teams prepare the lyrics and musical instructions; you generate the songs in your SUNO account.")}</p></div><LanguageSwitch locale={locale} onChange={chooseLocale} /></header>
    <section className="rounded-2xl border bg-white p-5 sm:p-7"><h2 className="text-xl text-steam-dark">{t("Nauja sesija", "New session")}</h2><form onSubmit={createSession} className="mt-5 flex flex-wrap items-end gap-4"><div className="min-w-0 flex-1 basis-72"><Field label={t("Sesijos pavadinimas", "Session title")} htmlFor="music-session-title"><Input id="music-session-title" data-testid="music-session-title" required minLength={1} maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></Field></div><Button data-testid="music-create-session" type="submit" size="lg" disabled={busy}><Plus aria-hidden="true" />{busy ? t("Kuriama…", "Creating…") : t("Sukurti sesiją", "Create session")}</Button></form><p className="mt-4 text-sm leading-relaxed text-muted-foreground">{t("15 dalyvių suskirstykite į 5 komandas po 3. Viena komanda dirba viename įrenginyje. Mokiniams paskyrų nereikia.", "Divide 15 participants into 5 teams of 3. Each team works on one device. Students do not need accounts.")}</p></section>
    {error && <LabNotice error>{error}</LabNotice>}
    <section><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="text-2xl text-steam-dark">{t("Mano sesijos", "My sessions")}</h2><Button type="button" variant="outline" disabled={loading} onClick={() => void load()}><RefreshCw aria-hidden="true" />{t("Atnaujinti", "Refresh")}</Button></div>{loading ? <p role="status" className="flex items-center gap-2 py-4"><Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("Skaitomos sesijos…", "Loading sessions…")}</p> : sessions.length === 0 ? <p className="rounded-2xl border bg-white p-6 text-muted-foreground">{t("Sukurkite pirmą sesiją aukščiau. Jos kodą parodykite komandoms.", "Create your first session above and share its code with the teams.")}</p> : <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">{sessions.map((session) => <li key={session.id}><Link href={`/music-lab/${session.id}`} className="block rounded-xl border bg-white p-5 transition-colors hover:border-steam-dark"><h3 className="break-words text-lg text-steam-dark">{session.title}</h3><div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm"><span className="font-mono font-semibold tracking-widest">{session.code}</span><span>{session.status === "open" ? t("Komandos gali prisijungti", "Teams can join") : t("Sesija užbaigta", "Session closed")}</span></div></Link></li>)}</ul>}</section>
    <section className="rounded-2xl bg-steam-dark p-5 text-white sm:p-7"><h2 className="text-xl">{t("Vedėjo eiga", "Facilitator flow")}</h2><ol className="mt-4 grid grid-cols-1 list-inside list-decimal gap-4 text-sm leading-relaxed sm:grid-cols-3"><li>{t("Parodykite veiklos kodą. Komandos rašo savo tekstą ir suformuoja Style.", "Share the activity code. Teams write their lyrics and prepare Style.")}</li><li>{t("SUNO pasirinkite Custom režimą. Atskirai įklijuokite Title, Lyrics ir Style. Pradėję generuoti pakeiskite būseną.", "Choose Custom mode in SUNO. Paste Title, Lyrics and Style separately. Update the status when generation starts.")}</li><li>{t("Pridėkite kūrinio nuorodą. Komandos išklauso V1, pakeičia vieną parametrą ir pateikia V2 eksperimentą.", "Add the song link. Teams listen to V1, change one parameter and submit a V2 experiment.")}</li></ol></section>
  </div>
}

export function MusicLabDashboard({ sessionId }: { sessionId: string }) {
  const { locale, chooseLocale, t } = useLabLocale()
  const [snapshot, setSnapshot] = useState<MusicSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState(false)
  const [live, setLive] = useState(false)
  const [presenting, setPresenting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [origin, setOrigin] = useState("https://pamokos.kusteam.app")
  const inFlight = useRef(false)
  const refresh = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try { setSnapshot(await labRequest<MusicSnapshot>(`/api/music-lab/sessions/${sessionId}`)); setRefreshError(false) }
    catch (failure) { setError(errorText(failure)); setRefreshError(true) }
    finally { inFlight.current = false }
  }, [sessionId])

  useEffect(() => {
    setOrigin(window.location.origin)
    void refresh()
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, 5000)
    const visible = () => { if (!document.hidden) void refresh() }
    window.addEventListener("online", visible)
    document.addEventListener("visibilitychange", visible)
    const supabase = createClient()
    let disposed = false
    let channel: ReturnType<typeof supabase.channel> | undefined
    void realtimeSignedIn(supabase).then(() => {
      if (disposed) return
      channel = supabase.channel(`music-lab-${sessionId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "music_sessions", filter: `id=eq.${sessionId}` }, () => void refresh())
        .on("postgres_changes", { event: "*", schema: "public", table: "music_teams", filter: `session_id=eq.${sessionId}` }, () => void refresh())
        .on("postgres_changes", { event: "*", schema: "public", table: "music_submissions", filter: `session_id=eq.${sessionId}` }, () => void refresh())
        .subscribe((status) => { if (!disposed) setLive(status === "SUBSCRIBED") })
    })
    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener("online", visible)
      document.removeEventListener("visibilitychange", visible)
      if (channel) void supabase.removeChannel(channel)
    }
  }, [sessionId, refresh])

  async function toggleSession() {
    if (!snapshot || busy) return
    setBusy(true); setError(null)
    try {
      await labRequest(`/api/music-lab/sessions/${sessionId}`, { method: "PATCH", body: JSON.stringify({ status: snapshot.session.status === "open" ? "closed" : "open" }) })
      await refresh()
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  if (!snapshot) return <div lang={locale} className="space-y-4 rounded-2xl border bg-white p-7"><h1 className="text-2xl text-steam-dark">Music Lab</h1><p role="status">{t("Atidaroma sesija…", "Opening session…")}</p>{error && <LabNotice error>{error}</LabNotice>}<Button type="button" variant="outline" onClick={() => void refresh()}>{t("Bandyti dar kartą", "Try again")}</Button><Button asChild variant="link"><Link href="/music-lab">{t("Mano sesijos", "My sessions")}</Link></Button></div>

  const joinUrl = `${origin}/musiclab?session=${snapshot.session.code}`
  const ready = snapshot.submissions.filter((submission) => submission.status === "ready").length

  return <div lang={locale} className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-5"><div className="min-w-0"><Link href="/music-lab" className="mb-4 inline-block min-h-11 py-3 text-sm underline underline-offset-4">{t("Mano sesijos", "My sessions")}</Link><LabEyebrow /><h1 className="break-words text-3xl text-steam-dark sm:text-4xl">{snapshot.session.title}</h1><p className="mt-2 text-sm text-muted-foreground">{live ? t("Atnaujinama realiu laiku; atsarginė patikra kas 5 s.", "Live updates; safety refresh every 5 s.") : t("Automatiškai atnaujinama kas 5 s.", "Automatically refreshing every 5 s.")}</p></div><LanguageSwitch locale={locale} onChange={chooseLocale} /></header>
    <section className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border bg-white p-5 sm:p-6"><div className="flex min-w-0 flex-wrap items-center gap-6"><QRCodeSVG value={joinUrl} size={112} title={t("Komandų prisijungimo QR kodas", "Team joining QR code")} /><div className="min-w-0"><p className="text-sm font-semibold">{t("Veiklos kodas", "Activity code")}</p><p data-testid="music-session-code" className="mt-1 font-mono text-3xl font-bold tracking-widest text-steam-dark sm:text-4xl">{snapshot.session.code}</p><Link className="mt-2 inline-block min-h-11 max-w-full break-all py-2 text-sm underline underline-offset-4" href={joinUrl} target="_blank" rel="noopener noreferrer">{joinUrl}</Link><p className="text-sm">{snapshot.teams.length}/{snapshot.session.max_teams} {t("komandų", "teams")} · {ready} {t("paruošta perklausai", "ready to listen")}</p></div></div><div className="flex flex-wrap gap-3"><Button type="button" onClick={() => setPresenting(true)}><Monitor aria-hidden="true" />{t("Didysis ekranas", "Presentation screen")}</Button><Button type="button" variant="outline" disabled={busy} onClick={() => void toggleSession()}>{snapshot.session.status === "open" ? t("Užbaigti sesiją", "Close session") : t("Atverti sesiją", "Reopen session")}</Button></div></section>
    {snapshot.session.status === "closed" && <LabNotice>{t("Sesija užbaigta. Komandos gali peržiūrėti savo rezultatus ir pateikti refleksiją. Naujų komandų ir versijų nebepriimama.", "Session closed. Teams can review their results and submit reflections. New teams and versions are no longer accepted.")}</LabNotice>}
    {refreshError && <LabNotice error>{t("Būsenos atnaujinti nepavyko. Rodomi paskutiniai gauti duomenys; patikra bus kartojama.", "Could not refresh the session. Showing the last received data; retrying automatically.")}</LabNotice>}
    {error && !refreshError && <LabNotice error>{error}</LabNotice>}
    {snapshot.teams.length === 0 ? <section className="rounded-2xl border bg-white p-8 text-center"><h2 className="text-xl text-steam-dark">{t("Laukiama komandų", "Waiting for teams")}</h2><p className="mx-auto mt-3 max-w-lg leading-relaxed text-muted-foreground">{t("Parodykite kodą didžiajame ekrane. Komandos įveda kodą ir pavadinimą; jų pateikimai atsiras čia.", "Show the code on the presentation screen. Teams enter the code and their name; their submissions will appear here.")}</p></section> : <div className="space-y-6">{snapshot.teams.map((team) => <section key={team.id} className="overflow-hidden rounded-2xl border bg-white"><div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/50 px-5 py-4 sm:px-6"><h2 className="break-words text-2xl text-steam-dark">{team.name}</h2><span className="text-sm">{snapshot.submissions.filter((submission) => submission.team_id === team.id).length}/2 {t("versijų", "versions")}</span></div><div className="grid grid-cols-1 gap-6 p-5 xl:grid-cols-2 sm:p-6">{([1, 2] as const).map((version) => { const submission = snapshot.submissions.find((candidate) => candidate.team_id === team.id && candidate.version === version); return submission ? <SubmissionCard key={submission.id} submission={submission} t={t} onSaved={refresh} /> : <div key={version} className="rounded-xl border border-dashed p-5"><h3 className="text-lg text-steam-dark">V{version}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{version === 1 ? t("Komanda dar ruošia giesmę.", "The team is still preparing its carol.") : t("V2 bus galima pateikti, kai V1 turės paruoštą kūrinį.", "V2 can be submitted after the V1 song is ready.")}</p></div> })}</div>{team.reflection && <div className="border-t px-5 py-4 sm:px-6"><h3 className="text-sm text-steam-dark">{t("Komandos refleksija", "Team reflection")}</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{team.reflection}</p></div>}</section>)}</div>}
    <p className="text-sm leading-relaxed text-muted-foreground">{t("SUNO Custom režime atskirai įklijuokite Title, Lyrics ir Style. Generavimas vyksta rankiniu būdu jūsų paskyroje. Komandų tekstai nerodomi kitoms komandoms.", "In SUNO Custom mode, paste Title, Lyrics and Style separately. Generate manually in your account. Teams cannot see other teams’ drafts.")}</p>
    {presenting && <Presentation snapshot={snapshot} joinUrl={joinUrl} t={t} onClose={() => setPresenting(false)} />}
  </div>
}

function SubmissionCard({ submission, t, onSaved }: { submission: MusicSubmission; t: LabText; onSaved: () => Promise<void> }) {
  const [url, setUrl] = useState(submission.suno_url ?? "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function save(status: MusicStatus, sunoUrl: string | null) {
    if (busy) return
    setBusy(true); setError(null); setSaved(false)
    try {
      await labRequest(`/api/music-lab/submissions/${submission.id}`, { method: "PATCH", body: JSON.stringify({ status, suno_url: sunoUrl }) })
      await onSaved()
      setSaved(true)
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  return <article data-testid={`music-submission-${submission.id}`} className="min-w-0 space-y-4 rounded-xl border p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-xl text-steam-dark">V{submission.version}</h3><StatusText status={submission.status} t={t} /></div>
    <div><p className="mb-2 text-sm font-semibold">Title</p><p className="mb-3 break-words text-lg font-bold text-steam-dark">{submission.title}</p><CopyButton value={submission.title} label="Copy Title" t={t} /></div>
    <p className="text-sm leading-relaxed"><span className="font-semibold">{t("Žinutė", "Message")}: </span>{submission.message}</p>
    {submission.changed_parameter && <p className="rounded-lg bg-highlight/20 px-3 py-2 text-sm leading-relaxed"><strong>{t("Vienas pakeitimas", "One change")}: {parameterLabel(submission.changed_parameter, t)}.</strong> {submission.hypothesis}</p>}
    <div className="space-y-2"><CopyButton value={submission.lyrics} label="Copy Lyrics" t={t} /><Textarea aria-label={`V${submission.version} Lyrics`} readOnly rows={7} value={submission.lyrics} className="resize-y font-mono leading-relaxed" /></div>
    <div className="space-y-2"><CopyButton value={submission.style_prompt} label="Copy Style" t={t} /><Textarea aria-label={`V${submission.version} Style`} lang="en" readOnly rows={5} value={submission.style_prompt} className="resize-y leading-relaxed" /></div>
    <div className="flex flex-wrap gap-2 border-t pt-4"><Button variant="outline" type="button" disabled={busy || submission.status === "generating"} onClick={() => void save("generating", submission.suno_url)}>{t("Pažymėti: generuojama", "Mark as generating")}</Button><Button variant="ghost" type="button" disabled={busy || submission.status === "submitted"} onClick={() => void save("submitted", submission.suno_url)}>{t("Grąžinti į eilę", "Return to queue")}</Button></div>
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); const trimmed = url.trim(); if (!isSunoUrl(trimmed)) { setError(t("Įveskite https://suno.com kūrinio nuorodą.", "Enter an https://suno.com song link.")); return }; void save("ready", trimmed) }}><Field label={t("SUNO kūrinio nuoroda", "SUNO song link")} htmlFor={`music-url-${submission.id}`}><Input id={`music-url-${submission.id}`} type="url" maxLength={2000} placeholder="https://suno.com/song/…" value={url} onChange={(event) => { setUrl(event.target.value); setSaved(false) }} /></Field><Button variant="outline" type="submit" disabled={busy || !url.trim()}><Check aria-hidden="true" />{busy ? t("Saugoma…", "Saving…") : t("Išsaugoti ir paruošti perklausai", "Save and mark ready")}</Button></form>
    {submission.suno_url && <a className="inline-flex min-h-11 items-center gap-2 py-2 text-sm font-semibold underline underline-offset-4" href={submission.suno_url} target="_blank" rel="noopener noreferrer"><Headphones className="h-4 w-4" aria-hidden="true" />{t("Atidaryti kūrinį", "Open song")}</a>}
    {saved && <p role="status" className="text-sm">{t("Išsaugota.", "Saved.")}</p>}
    {error && <LabNotice error>{error}</LabNotice>}
  </article>
}

function Presentation({ snapshot, joinUrl, t, onClose }: { snapshot: MusicSnapshot; joinUrl: string; t: LabText; onClose: () => void }) {
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}><DialogContent aria-describedby={undefined} className="inset-0 left-0 top-0 z-[70] h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-none border-0 bg-steam-dark p-5 text-white sm:rounded-none sm:p-10">
    <div className="mx-auto w-full max-w-7xl"><header className="flex flex-wrap items-start justify-between gap-5"><div><p className="text-sm font-semibold uppercase tracking-widest">KU STEAM · Music Lab</p><DialogTitle asChild><h2 className="mt-3 text-3xl sm:text-5xl">{snapshot.session.title}</h2></DialogTitle></div><Button type="button" variant="outline" onClick={onClose}><X aria-hidden="true" />{t("Grįžti į valdymą", "Back to dashboard")}</Button></header><section className="my-10 flex flex-wrap items-center justify-between gap-8 rounded-2xl border border-white/30 p-6 sm:p-8"><div className="min-w-0"><p className="text-lg">{t("Veiklos kodas", "Activity code")}</p><p className="mt-2 break-all font-mono text-4xl font-bold tracking-[0.15em] text-highlight sm:text-6xl">{snapshot.session.code}</p><p className="mt-4 break-all text-base">{joinUrl}</p><p className="mt-4 text-xl">{snapshot.teams.length}/5 {t("komandų", "teams")}</p></div><div className="rounded-xl bg-white p-4"><QRCodeSVG value={joinUrl} size={176} title={t("Prisijungti prie Music Lab", "Join Music Lab")} /></div></section><div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">{snapshot.teams.map((team) => <PresentationTeam key={team.id} team={team} submissions={snapshot.submissions.filter((submission) => submission.team_id === team.id)} t={t} />)}{snapshot.teams.length === 0 && <p className="text-xl">{t("Komandos, nuskaitykite kodą ir pradėkite kurti.", "Teams, scan the code and start creating.")}</p>}</div><p className="mt-10 max-w-3xl text-lg leading-relaxed">{t("Klausydamiesi palyginkite: kas pasikeitė? Ar rezultatas atitinka komandos spėjimą? Vienas DI bandymas dar neįrodo priežasties.", "As you listen, compare: what changed? Did the result match the team’s prediction? One AI trial does not prove a cause.")}</p></div>
  </DialogContent></Dialog>
}

function PresentationTeam({ team, submissions, t }: { team: MusicTeam; submissions: MusicSubmission[]; t: LabText }) {
  return <article className="min-w-0 rounded-2xl border border-white/30 p-6"><h3 className="break-words text-2xl">{team.name}</h3>{submissions.length === 0 ? <p className="mt-4 text-base">{t("Kuria savo giesmę", "Creating their carol")}</p> : <div className="mt-5 space-y-5">{submissions.map((submission) => <div key={submission.id}><p className="break-words text-lg font-bold">V{submission.version} · {submission.title}</p><p className="mt-2 text-base">{submission.status === "ready" ? t("Paruošta perklausai", "Ready to listen") : submission.status === "generating" ? t("Generuojama", "Generating") : t("Pateikta vedėjui", "Submitted")}</p>{submission.status === "ready" && submission.suno_url && <Button asChild className="mt-3 bg-highlight text-steam-dark hover:bg-highlight/90"><a href={submission.suno_url} target="_blank" rel="noopener noreferrer"><Headphones aria-hidden="true" />{t(`Klausyti V${submission.version}`, `Listen to V${submission.version}`)}</a></Button>}{submission.changed_parameter && <p className="mt-3 text-sm leading-relaxed">{parameterLabel(submission.changed_parameter, t)}: {submission.hypothesis}</p>}</div>)}</div>}</article>
}

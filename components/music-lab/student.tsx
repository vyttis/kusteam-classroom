"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { FlaskConical, Headphones, Loader2, Send } from "lucide-react"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { buildStylePrompt, buildV2StylePrompt, CHANGED_PARAMETERS, DEFAULT_DRAFT, MUSIC_OPTIONS, musicDraftSchema, validateExperiment, type ChangedParameter, type MusicDraft, type MusicState, type MusicSubmission } from "@/lib/music-lab/domain"
import { Field, LabEyebrow, LabNotice, LabSelect, PublicLabHeader, StatusText, draftKey, errorText, labRequest, tokenKey, useLabLocale, type LabText } from "./ui"
import { optionLabel, parameterLabel } from "./options"

type SavedDraft = { schemaVersion: 1; draft: MusicDraft; customStyle: boolean; parameter: ChangedParameter; hypothesis: string }
const initialDraft = (): MusicDraft => ({ ...DEFAULT_DRAFT, instruments: [...DEFAULT_DRAFT.instruments], style_prompt: buildStylePrompt(DEFAULT_DRAFT) })
const draftOnly = (source: MusicDraft): MusicDraft => ({ title: source.title, lyrics: source.lyrics, message: source.message, genre: source.genre, tempo: source.tempo, vocal: source.vocal, instruments: [...source.instruments], mood: source.mood, instructions: source.instructions, style_prompt: source.style_prompt })
const cachedDraftSchema = musicDraftSchema.extend({
  title: z.string().max(120), lyrics: z.string().max(5000), message: z.string().max(500),
  style_prompt: z.string().max(4000), instruments: z.array(z.enum(MUSIC_OPTIONS.instruments)).max(8),
})

export function MusicLabStudent({ code }: { code: string }) {
  const { locale, chooseLocale, t } = useLabLocale()
  const [state, setState] = useState<MusicState | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [missingToken, setMissingToken] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [networkError, setNetworkError] = useState(false)
  const [draft, setDraft] = useState<MusicDraft>(initialDraft)
  const [customStyle, setCustomStyle] = useState(false)
  const [version, setVersion] = useState<1 | 2>(1)
  const [parameter, setParameter] = useState<ChangedParameter>("tempo")
  const [hypothesis, setHypothesis] = useState("")
  const [editing, setEditing] = useState(true)
  const [hydrated, setHydrated] = useState(false)
  const [storageFailed, setStorageFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  useEffect(() => {
    try {
      const saved = localStorage.getItem(tokenKey(code))
      setToken(saved)
      setMissingToken(!saved)
      const v2 = localStorage.getItem(draftKey(code, 2))
      const cached = v2 ?? localStorage.getItem(draftKey(code, 1))
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as SavedDraft
          if (parsed.schemaVersion === 1 && parsed.draft) {
            // An unfinished song has empty fields; all shapes and option
            // values are still checked before restoring the local draft.
            const candidate = cachedDraftSchema.safeParse(parsed.draft)
            if (candidate.success) {
              setDraft(candidate.data)
              setCustomStyle(Boolean(parsed.customStyle))
              setHypothesis(typeof parsed.hypothesis === "string" ? parsed.hypothesis : "")
              setParameter(CHANGED_PARAMETERS.includes(parsed.parameter) ? parsed.parameter : "tempo")
              if (v2) setVersion(2)
            }
          }
        } catch { /* A damaged draft must not block access to submitted work. */ }
      }
    } catch { setMissingToken(true); setStorageFailed(true) }
    setHydrated(true)
  }, [code])

  useEffect(() => {
    if (!hydrated || !editing) return
    try {
      localStorage.setItem(draftKey(code, version), JSON.stringify({ schemaVersion: 1, draft, customStyle, parameter, hypothesis } satisfies SavedDraft))
      setStorageFailed(false)
    } catch { setStorageFailed(true) }
  }, [code, draft, customStyle, parameter, hypothesis, version, hydrated, editing])

  const refresh = useCallback(async () => {
    if (!token || inFlight.current) return
    inFlight.current = true
    try {
      const latest = await labRequest<MusicState>(`/api/music-lab/state?code=${encodeURIComponent(code)}`, { headers: { "x-session-token": token } })
      setState(latest)
      setNetworkError(false)
    } catch (failure) {
      setNetworkError(true)
      setError(errorText(failure))
    } finally { inFlight.current = false }
  }, [code, token])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, 4000)
    const visible = () => { if (!document.hidden) void refresh() }
    window.addEventListener("online", visible)
    document.addEventListener("visibilitychange", visible)
    return () => { clearInterval(timer); window.removeEventListener("online", visible); document.removeEventListener("visibilitychange", visible) }
  }, [refresh])

  const base = state?.submissions.find((submission) => submission.version === 1)
  const v2 = state?.submissions.find((submission) => submission.version === 2)
  const closed = state?.session.status === "closed"
  const isLocked = (key: keyof MusicDraft) => version === 2 && key !== parameter

  function changeField<K extends keyof MusicDraft>(key: K, value: MusicDraft[K]) {
    setError(null)
    if (version === 1 && key === "style_prompt") setCustomStyle(true)
    setDraft((current) => {
      const next = { ...current, [key]: value }
      if (version === 2 && base) next.style_prompt = buildV2StylePrompt(base, parameter, next)
      else if (!customStyle && ["genre", "tempo", "vocal", "instruments", "mood", "instructions"].includes(key)) next.style_prompt = buildStylePrompt(next)
      return next
    })
  }

  function startExperiment() {
    if (!base) return
    setVersion(2)
    setParameter("tempo")
    setDraft(draftOnly(base))
    setHypothesis("")
    setEditing(true)
    setError(null)
    window.scrollTo({ top: 0, behavior: "instant" })
  }

  function changeParameter(next: ChangedParameter) {
    if (!base) return
    setParameter(next)
    setDraft(draftOnly(base))
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !token || !state) return
    setError(null)
    const parsed = musicDraftSchema.safeParse(draft)
    if (!parsed.success) { setError(t(parsed.error.issues[0]?.message ?? "Patikrinkite laukus.", "Check the required fields and text lengths.")); return }
    if (!draft.lyrics.replace(/\[[^\]]+\]/g, "").trim()) { setError(t("Parašykite savo giesmės žodžius.", "Write your own carol lyrics.")); return }
    if (version === 2 && base) {
      const problem = validateExperiment(base, parsed.data, parameter)
      if (problem) { setError(t(problem, "Change only the selected parameter and keep the other fields unchanged.")); return }
      if (!hypothesis.trim()) { setError(t("Užrašykite, kokio pokyčio tikitės ir kodėl.", "Write what change you expect and why.")); return }
    }
    setBusy(true)
    try {
      await labRequest<{ submission: MusicSubmission }>("/api/music-lab/submit", { method: "POST", headers: { "x-session-token": token }, body: JSON.stringify({ code, version, draft: parsed.data, changed_parameter: version === 2 ? parameter : null, hypothesis: version === 2 ? hypothesis.trim() : "" }) })
      setEditing(false)
      await refresh()
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  return <div lang={locale} className="min-h-screen bg-muted/50">
    <PublicLabHeader locale={locale} onChange={chooseLocale} />
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div><LabEyebrow /><h1 className="text-3xl text-steam-dark sm:text-4xl">{state?.team.name ?? t("Komandos studija", "Team studio")}</h1><p className="mt-2 text-muted-foreground">{state?.session.title ?? t("Kalėdinių giesmių kūryba", "Christmas carol creation")} · <span className="font-mono">{code}</span></p></div>
        {state && <p className="rounded-full border bg-white px-4 py-2 text-sm font-semibold">{t("Versija", "Version")} {editing ? version : v2 ? 2 : 1}</p>}
      </header>
      {missingToken ? <LabNotice error>{storageFailed ? t("Naršyklė negali atkurti komandos prieigos. Leiskite svetainės duomenų saugojimą.", "Your browser cannot restore team access. Allow site storage.") : t("Šioje naršyklėje komandos prieigos nėra. Grįžkite į įrenginį, kuriuo prisijungėte, arba įveskite kodą.", "This browser has no team access. Return to the device you joined with or enter the code.")} <Link href={`/musiclab?session=${encodeURIComponent(code)}`} className="underline underline-offset-4">{t("Įvesti kodą", "Enter code")}</Link></LabNotice> : !state ? <div className="space-y-4 rounded-2xl border bg-white p-8"><p className="flex items-center gap-3"><Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("Atidaroma komandos studija…", "Opening your studio…")}</p>{error && <LabNotice error>{error}</LabNotice>}<Button type="button" variant="outline" onClick={() => void refresh()}>{t("Bandyti dar kartą", "Try again")}</Button></div> : <>
        {networkError && <LabNotice error>{t("Ryšys nutrūko. Rodoma paskutinė gauta būsena. Juodraštis liko šiame įrenginyje; ryšys tikrinamas automatiškai.", "Connection lost. Showing the last received state. Your draft remains on this device; reconnecting automatically.")}</LabNotice>}
        {closed && <LabNotice>{t("Vedėjas užbaigė sesiją. Kūriniai ir refleksija tebepasiekiami, nauji bandymai nebepriimami.", "The facilitator closed this session. Results and reflection remain available; new submissions are closed.")}</LabNotice>}
        {storageFailed && <LabNotice error>{t("Nepavyko išsaugoti juodraščio šiame įrenginyje. Neuždarykite puslapio, kol neperdavėte kūrinio vedėjui.", "Your draft could not be saved on this device. Keep this page open until you have submitted the song.")}</LabNotice>}
        {state.submissions.length > 0 && <section aria-label={t("Jūsų kūriniai", "Your songs")} className="grid grid-cols-1 gap-4 md:grid-cols-2">{state.submissions.map((submission) => <StudentResult key={submission.id} submission={submission} t={t} />)}</section>}
        {base?.status === "ready" && !v2 && version === 1 && !closed && <section className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border-2 border-highlight bg-white p-5 sm:p-6"><div><h2 className="text-xl text-steam-dark">{t("Pasiruošę vieno parametro eksperimentui?", "Ready for a one-parameter experiment?")}</h2><p className="mt-2 max-w-2xl text-sm leading-relaxed">{t("Palikite tą patį tekstą, pakeiskite vieną muzikinį pasirinkimą ir užrašykite, ko tikitės. Abi versijos liks palyginimui.", "Keep the lyrics, change one musical choice and predict the result. Both versions will remain available to compare.")}</p></div><Button data-testid="music-start-v2" type="button" onClick={startExperiment}><FlaskConical aria-hidden="true" />{t("Kurti V2 eksperimentą", "Create a V2 experiment")}</Button></section>}
        {editing && !closed && !state.submissions.some((submission) => submission.version === version) && <form onSubmit={submit} className="space-y-6">
          {version === 2 && <section className="rounded-2xl border-2 border-highlight bg-highlight/10 p-5 sm:p-6"><h2 className="text-xl text-steam-dark">{t("V2 · vienas pakeitimas", "V2 · one change")}</h2><p className="mt-2 text-sm leading-relaxed">{t("Kiti laukai užrakinti, kad galėtumėte palyginti vieno pasirinkimo poveikį. DI rezultatai vis tiek gali skirtis atsitiktinai.", "Other fields are locked so you can compare one choice. AI output can still vary randomly.")}</p><div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2"><Field label={t("Keičiamas parametras", "Parameter to change")} htmlFor="music-parameter"><LabSelect id="music-parameter" data-testid="music-experiment-parameter" value={parameter} onChange={(event) => changeParameter(event.target.value as ChangedParameter)}>{CHANGED_PARAMETERS.map((key) => <option key={key} value={key}>{parameterLabel(key, t)}</option>)}</LabSelect></Field><Field label={t("Spėjimas: kas pasikeis ir kodėl?", "Prediction: what will change and why?")} htmlFor="music-hypothesis"><Textarea id="music-hypothesis" data-testid="music-hypothesis" required maxLength={600} value={hypothesis} onChange={(event) => setHypothesis(event.target.value)} /></Field></div></section>}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.05fr_1fr]">
            <section className="space-y-5 rounded-2xl border bg-white p-5 sm:p-6">
              <h2 className="text-2xl text-steam-dark">{t("Jūsų giesmė", "Your carol")}</h2>
              <Field label={t("Giesmės pavadinimas", "Carol title")} htmlFor="music-title"><Input id="music-title" data-testid="music-title" value={draft.title} required maxLength={120} disabled={isLocked("title")} onChange={(event) => changeField("title", event.target.value)} /></Field>
              <Field label={t("Žinutė klausytojui", "Message for the listener")} htmlFor="music-message" hint={t("Ką norite pasakyti savo giesme?", "What do you want your carol to say?")}><Textarea id="music-message" data-testid="music-message" value={draft.message} required maxLength={500} disabled={isLocked("message")} onChange={(event) => changeField("message", event.target.value)} /></Field>
              <Field label={t("Lyrics · jūsų lietuviškas tekstas", "Lyrics · your Lithuanian words")} htmlFor="music-lyrics" hint={t("Rašykite originalius žodžius. Posmus žymėkite [Verse 1], [Verse 2], priedainį [Chorus]. Šis laukas atskirai keliaus į SUNO Lyrics.", "Write original lyrics. Mark verses [Verse 1], [Verse 2] and the chorus [Chorus]. This field goes separately into SUNO Lyrics.")}><Textarea id="music-lyrics" data-testid="music-lyrics" value={draft.lyrics} required maxLength={5000} disabled={isLocked("lyrics")} rows={17} className="min-h-80 resize-y font-mono text-base leading-relaxed md:text-base" onChange={(event) => changeField("lyrics", event.target.value)} /></Field>
            </section>
            <section className="space-y-5 rounded-2xl border bg-white p-5 sm:p-6">
              <h2 className="text-2xl text-steam-dark">{t("Muzikos studija", "Music studio")}</h2>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <Field label={t("Žanras", "Genre")} htmlFor="music-genre"><LabSelect id="music-genre" value={draft.genre} disabled={isLocked("genre")} onChange={(event) => changeField("genre", event.target.value as MusicDraft["genre"])}>{MUSIC_OPTIONS.genre.map((value) => <option key={value} value={value}>{optionLabel(value, t)}</option>)}</LabSelect></Field>
                <Field label={t("Tempas (BPM)", "Tempo (BPM)")} htmlFor="music-tempo"><Input id="music-tempo" type="number" min={50} max={160} step={1} required value={draft.tempo} disabled={isLocked("tempo")} onChange={(event) => changeField("tempo", Number(event.target.value))} /></Field>
                <Field label={t("Vokalas", "Vocal")} htmlFor="music-vocal"><LabSelect id="music-vocal" value={draft.vocal} disabled={isLocked("vocal")} onChange={(event) => changeField("vocal", event.target.value as MusicDraft["vocal"])}>{MUSIC_OPTIONS.vocal.map((value) => <option key={value} value={value}>{optionLabel(value, t)}</option>)}</LabSelect></Field>
                <Field label={t("Nuotaika", "Mood")} htmlFor="music-mood"><LabSelect id="music-mood" value={draft.mood} disabled={isLocked("mood")} onChange={(event) => changeField("mood", event.target.value as MusicDraft["mood"])}>{MUSIC_OPTIONS.mood.map((value) => <option key={value} value={value}>{optionLabel(value, t)}</option>)}</LabSelect></Field>
              </div>
              <fieldset disabled={isLocked("instruments")}><legend className="mb-2 text-sm font-semibold text-steam-dark">{t("Instrumentai · bent vienas", "Instruments · choose at least one")}</legend><div className="grid grid-cols-2 gap-2">{MUSIC_OPTIONS.instruments.map((value) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-steam-dark has-[:checked]:bg-muted"><input type="checkbox" className="h-4 w-4 accent-steam-dark" checked={draft.instruments.includes(value)} onChange={(event) => changeField("instruments", event.target.checked ? [...draft.instruments, value] : draft.instruments.filter((instrument) => instrument !== value))} />{optionLabel(value, t)}</label>)}</div></fieldset>
              <Field label={t("Papildomos instrukcijos anglų kalba", "Additional instructions in English")} htmlFor="music-instructions" hint={t("Neprivaloma. Pavyzdžiui: gentle intro, strong chorus, no drums.", "Optional. For example: gentle intro, strong chorus, no drums.")}><Textarea id="music-instructions" value={draft.instructions} maxLength={800} disabled={isLocked("instructions")} onChange={(event) => changeField("instructions", event.target.value)} /></Field>
              <div className="border-t pt-5"><Field label={t("SUNO Style · anglų kalba", "SUNO Style · English")} htmlFor="music-style" hint={version === 2 && parameter !== "style_prompt" ? t("Instrukcija išsaugo V1 pasirinkimus ir prideda vieno parametro pakeitimą.", "This preserves the V1 choices and adds the single parameter change.") : t("Instrukcija surenkama iš jūsų pasirinkimų. Galite ją taisyti, žodžiai lieka atskirame Lyrics lauke.", "Assembled from your choices. You can edit it; the lyrics stay in the separate Lyrics field.")}><Textarea id="music-style" data-testid="music-style" lang="en" value={draft.style_prompt} required maxLength={version === 2 ? 4000 : 2000} rows={8} readOnly={version === 2 && parameter !== "style_prompt"} className="resize-y text-base leading-relaxed md:text-base" onChange={(event) => changeField("style_prompt", event.target.value)} /></Field>{version === 1 && <Button type="button" variant="outline" className="mt-3" onClick={() => { setDraft((current) => ({ ...current, style_prompt: buildStylePrompt(current) })); setCustomStyle(false) }}>{t("Pakeisti Style pagal nustatymus", "Replace Style from settings")}</Button>}{customStyle && version === 1 && <p className="mt-2 text-sm text-muted-foreground">{t("Style taisytas ranka. Muzikos nustatymai jo neperrašys; atnaujinti galite mygtuku aukščiau.", "Style was edited manually. Settings will not overwrite it; use the button above to replace it.")}</p>}</div>
            </section>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border bg-white p-5 sm:p-6"><div className="max-w-2xl space-y-2"><p className="text-sm leading-relaxed">{t("Perduodami kūrinį patvirtinate, kad tekstą sukūrė jūsų komanda. Pateikta versija bus išsaugota palyginimui ir neberedaguojama.", "By submitting, you confirm that your team wrote these lyrics. This version will be saved for comparison and cannot be edited after submission.")}</p><p className="text-sm text-muted-foreground">{t("Juodraštis saugomas šiame įrenginyje.", "Your draft is saved on this device.")}</p></div><Button type="submit" data-testid="music-submit" size="lg" disabled={busy || networkError}><Send aria-hidden="true" />{busy ? t("Perduodama…", "Submitting…") : t(`Perduoti V${version} vedėjui`, `Submit V${version} to facilitator`)}</Button></div>
        </form>}
        {error && !networkError && <LabNotice error>{error}</LabNotice>}
        {base && <Reflection code={code} token={token!} initial={state.team.reflection} t={t} />}
      </>}
      <footer className="border-t pt-5 text-sm text-muted-foreground"><Link href="/privatumas" className="underline underline-offset-4">{t("Privatumas", "Privacy")}</Link><span className="mx-2">·</span>{t("Mokinių SUNO prisijungimų nereikia. Muziką generuoja vedėjas.", "Students do not need SUNO logins. The facilitator generates the music.")}</footer>
    </main>
  </div>
}

function StudentResult({ submission, t }: { submission: MusicSubmission; t: LabText }) {
  return <article className="rounded-2xl border bg-white p-5 sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm font-bold">V{submission.version}</p><StatusText status={submission.status} t={t} /></div><h2 className="mt-4 break-words text-2xl text-steam-dark">{submission.title}</h2>{submission.changed_parameter && <p className="mt-2 text-sm">{t("Pakeista", "Changed")}: {parameterLabel(submission.changed_parameter, t)}. {submission.hypothesis}</p>}{submission.status === "ready" && submission.suno_url ? <Button asChild className="mt-5"><a href={submission.suno_url} target="_blank" rel="noopener noreferrer"><Headphones aria-hidden="true" />{t(`Klausyti V${submission.version}`, `Listen to V${submission.version}`)}</a></Button> : <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{submission.status === "generating" ? t("Vedėjas generuoja kūrinį SUNO. Nuoroda čia atsiras, kai rezultatas bus paruoštas.", "The facilitator is generating your song in SUNO. Its link will appear here when ready.") : t("Jūsų versija perduota vedėjui. Galite laukti rezultato šiame puslapyje.", "Your version has been sent to the facilitator. Keep this page open for the result.")}</p>}<details className="mt-5 border-t pt-3"><summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{t("Peržiūrėti perduotą tekstą ir Style", "Review submitted Lyrics and Style")}</summary><h3 className="mt-3 text-sm">Lyrics</h3><pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{submission.lyrics}</pre><h3 className="mt-4 text-sm">Style</h3><p lang="en" className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{submission.style_prompt}</p></details></article>
}

function Reflection({ code, token, initial, t }: { code: string; token: string; initial: string; t: LabText }) {
  const [text, setText] = useState(initial)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return <section className="rounded-2xl border bg-white p-5 sm:p-6"><h2 className="text-xl text-steam-dark">{t("Ką išgirdote?", "What did you hear?")}</h2><form className="mt-4 space-y-4" onSubmit={async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(null); setSaved(false)
    try { await labRequest("/api/music-lab/reflection", { method: "POST", headers: { "x-session-token": token }, body: JSON.stringify({ code, reflection: text }) }); setSaved(true) }
    catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }}><Field label={t("Komandos refleksija", "Team reflection")} htmlFor="music-reflection" hint={t("Kas pavyko? Kuo skyrėsi V1 ir V2? Kurį skirtumą siejate su pasirinktu parametru, o ko vienu bandymu įrodyti negalite?", "What worked? How did V1 and V2 differ? Which difference may relate to the changed parameter, and what cannot one trial prove?")}><Textarea id="music-reflection" data-testid="music-reflection" rows={4} maxLength={1200} required value={text} onChange={(event) => { setText(event.target.value); setSaved(false) }} /></Field><Button data-testid="music-save-reflection" type="submit" variant="outline" disabled={busy}>{busy ? t("Saugoma…", "Saving…") : t("Išsaugoti refleksiją", "Save reflection")}</Button>{saved && <LabNotice>{t("Refleksija išsaugota.", "Reflection saved.")}</LabNotice>}{error && <LabNotice error>{error}</LabNotice>}</form></section>
}

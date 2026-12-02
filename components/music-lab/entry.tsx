"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Headphones, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LabEyebrow, LabNotice, Field, PublicLabHeader, errorText, labRequest, tokenKey, useLabLocale } from "./ui"

export function MusicLabEntry({ initialCode = "" }: { initialCode?: string }) {
  const { locale, chooseLocale, t } = useLabLocale()
  const router = useRouter()
  const [code, setCode] = useState(initialCode.toUpperCase())
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function join(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const normalizedCode = code.trim().toUpperCase()
    try {
      // Check persistence before making a team, so a blocked browser cannot
      // create a team and immediately lose its only access token.
      const probe = "music-lab:storage-check"
      localStorage.setItem(probe, "1")
      localStorage.removeItem(probe)
      if (localStorage.getItem(tokenKey(normalizedCode))) {
        router.push(`/musiclab/${encodeURIComponent(normalizedCode)}`)
        return
      }
      const joinKey = `music-lab:join:${normalizedCode}:${name.trim().toLocaleLowerCase("lt")}`
      let joinId = localStorage.getItem(joinKey)
      if (!joinId) {
        joinId = crypto.randomUUID()
        localStorage.setItem(joinKey, joinId)
      }
      const result = await labRequest<{ session_token: string }>("/api/music-lab/join", {
        method: "POST", body: JSON.stringify({ code: normalizedCode, name: name.trim(), join_id: joinId }),
      })
      localStorage.setItem(tokenKey(normalizedCode), result.session_token)
      router.push(`/musiclab/${encodeURIComponent(normalizedCode)}`)
    } catch (failure) {
      const storageFailure = failure instanceof DOMException && ["SecurityError", "QuotaExceededError"].includes(failure.name)
      setError(storageFailure ? t("Naršyklė negali išsaugoti komandos prieigos. Leiskite svetainės duomenų saugojimą ir bandykite dar kartą.", "Your browser cannot save team access. Allow site storage and try again.") : errorText(failure))
    } finally { setBusy(false) }
  }

  return <div lang={locale} className="min-h-screen bg-muted/50">
    <PublicLabHeader locale={locale} onChange={chooseLocale} />
    <main className="mx-auto grid grid-cols-1 max-w-6xl gap-10 px-4 py-10 sm:px-6 sm:py-16 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
      <section>
        <LabEyebrow />
        <h1 className="max-w-xl text-4xl leading-tight text-steam-dark sm:text-5xl">{t("Kalėdinių giesmių kūryba", "Christmas carol creation")}</h1>
        <p className="mt-5 max-w-xl text-lg leading-relaxed">{t("Jūsų žodžiai. Jūsų muzikiniai sprendimai. Vienas pakeitimas, kurį galima išgirsti.", "Your lyrics. Your musical choices. One change you can hear.")}</p>
        <div className="mt-8 space-y-5 border-l-4 border-highlight pl-5">
          <div><h2 className="text-lg text-steam-dark">{t("Sukurkite", "Create")}</h2><p className="mt-1 leading-relaxed">{t("Komandoje pasidalykite tekstų autoriaus, muzikos prodiuserio ir DI instrukcijų kūrėjo vaidmenimis. Parašykite savo lietuvišką giesmę.", "Share the lyricist, music producer and prompt designer roles. Write your own Lithuanian carol.")}</p></div>
          <div><h2 className="text-lg text-steam-dark">{t("Išklausykite", "Listen")}</h2><p className="mt-1 leading-relaxed">{t("Pasirinkite skambesį ir perduokite tekstą bei Style vedėjui. Jis sugeneruos muziką savo SUNO paskyroje.", "Choose the sound and send your Lyrics and Style to the facilitator, who generates the music in their SUNO account.")}</p></div>
          <div><h2 className="text-lg text-steam-dark">{t("Pakeiskite ir palyginkite", "Change and compare")}</h2><p className="mt-1 leading-relaxed">{t("V2 bandyme pakeiskite vieną parametrą, užrašykite spėjimą ir palyginkite abu rezultatus. Kiek pokytį lėmė jūsų sprendimas, o kiek DI atsitiktinumas?", "In V2, change one parameter, write a prediction and compare the results. What came from your choice, and what may be AI variation?")}</p></div>
        </div>
        <p className="mt-7 flex items-center gap-2 text-sm text-muted-foreground"><Users className="h-4 w-4 shrink-0" aria-hidden="true" />{t("15 dalyvių · 5 komandos po 3", "15 participants · 5 teams of 3")}</p>
      </section>
      <section className="self-start rounded-2xl border bg-white p-5 shadow-sm sm:p-8">
        <Headphones className="mb-4 h-8 w-8 text-steam-dark" aria-hidden="true" />
        <h2 className="text-2xl text-steam-dark">{t("Prisijungti prie veiklos", "Join the activity")}</h2>
        <p className="mt-2 leading-relaxed text-muted-foreground">{t("Vienas įrenginys vienai komandai. SUNO paskyros jums nereikia.", "Use one device per team. You do not need a SUNO account.")}</p>
        <form onSubmit={join} className="mt-6 space-y-5">
          <Field label={t("Veiklos kodas", "Activity code")} htmlFor="music-code"><Input id="music-code" data-testid="music-session-code" name="activity-code" autoComplete="off" required minLength={8} maxLength={8} value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} className="font-mono text-lg uppercase tracking-widest" /></Field>
          <Field label={t("Komandos pavadinimas", "Team name")} htmlFor="music-name" hint={t("Sugalvokite pavadinimą be tikrų vardų.", "Choose a name without real names.")}><Input id="music-name" data-testid="music-team-name" name="team-name" required maxLength={40} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} /></Field>
          {error && <LabNotice error>{error}</LabNotice>}
          <Button data-testid="music-join" size="lg" className="w-full" disabled={busy}>{busy ? t("Jungiama…", "Joining…") : t("Prisijungti prie veiklos", "Join the activity")}</Button>
        </form>
        <p className="mt-5 text-sm leading-relaxed text-muted-foreground">{t("Komandos prieiga ir juodraštis saugomi šiame įrenginyje. Grįžkite ta pačia naršykle.", "Team access and your draft are saved on this device. Return using the same browser.")} <Link href="/privatumas" className="underline underline-offset-4">{t("Privatumas", "Privacy")}</Link></p>
        <div className="mt-8 border-t pt-6"><h3 className="text-lg text-steam-dark">{t("Vedėjui", "For the facilitator")}</h3><p className="mt-2 text-sm leading-relaxed">{t("Sukurkite sesiją, parodykite kodą ir priimkite komandų kūrinius.", "Create a session, share its code and receive the teams’ songs.")}</p><Button asChild variant="outline" className="mt-4"><Link href="/music-lab">{t("Vesti veiklą", "Facilitate activity")}</Link></Button></div>
      </section>
    </main>
  </div>
}

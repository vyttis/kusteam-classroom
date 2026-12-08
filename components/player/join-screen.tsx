"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight } from "lucide-react"
import { SteamRays } from "@/components/brand/steam-rays"
import { QRScanner } from "@/components/player/qr-scanner"
import { PRIMARY_BUTTON, SCREEN, TEXT_BUTTON } from "@/components/player/play-ui"
import { PrivacyLink } from "@/components/privacy-link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getPlayerSession } from "@/lib/game/session"

const CODE_LENGTH = 6
const CODE_FORMAT = /^[A-Z0-9]{6}$/
const CHECK_TIMEOUT_MS = 10_000

const errors = {
  format: "Įveskite 6 ženklų kodą iš raidžių arba skaitmenų.",
  missing: "Veikla nerasta. Patikrinkite kodą arba paprašykite vedėjo pakartoti.",
  finished: "Ši veikla jau baigta. Paprašykite vedėjo naujo kodo.",
  connection: "Nepavyko patikrinti kodo. Patikrinkite interneto ryšį ir bandykite dar kartą.",
}

type EntryError = keyof typeof errors

/** Manual checks stay on /prisijungti; QR and valid codes keep the existing activity route. */
export function JoinScreen() {
  const [code, setCode] = useState("")
  const [error, setError] = useState<EntryError | null>(null)
  const [checking, setChecking] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const currentCheck = useRef<AbortController | null>(null)
  const router = useRouter()
  const codeId = useId()

  useEffect(() => () => {
    currentCheck.current?.abort()
    currentCheck.current = null
  }, [])

  function cancelCheck() {
    currentCheck.current?.abort()
    currentCheck.current = null
    setChecking(false)
  }

  function showError(reason: EntryError) {
    setError(reason)
    inputRef.current?.focus()
    if (reason !== "connection") inputRef.current?.select()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (currentCheck.current) return
    if (!CODE_FORMAT.test(code)) {
      showError("format")
      return
    }
    const activityPath = `/play/${code}`
    // Existing teams can still open their saved progress and reflection,
    // including after the facilitator has ended the activity.
    if (getPlayerSession(code)) {
      router.push(activityPath)
      return
    }

    const controller = new AbortController()
    currentCheck.current = controller
    const timeout = window.setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
    setChecking(true)
    setError(null)
    try {
      const response = await fetch(`/api/play/status?game_code=${encodeURIComponent(code)}`, {
        cache: "no-store",
        signal: controller.signal,
      })
      if (currentCheck.current !== controller) return
      if (response.status === 404) {
        showError("missing")
        return
      }
      if (!response.ok) {
        showError("connection")
        return
      }
      const result = (await response.json()) as { status?: string | null } | null
      if (currentCheck.current !== controller) return
      const status = result?.status
      if (status === "active" || status === "draft" || status === "paused") {
        router.push(activityPath)
      } else {
        showError(status === null ? "missing" : status === "finished" ? "finished" : "connection")
      }
    } catch {
      if (currentCheck.current === controller) showError("connection")
    } finally {
      window.clearTimeout(timeout)
      if (currentCheck.current === controller) {
        currentCheck.current = null
        setChecking(false)
      }
    }
  }

  function handleQRScan(gameCode: string) {
    cancelCheck()
    router.push(`/play/${gameCode}`)
  }

  return (
    <main className={`${SCREEN} flex justify-center px-4 py-6 sm:items-center`}>
      <div className="w-full max-w-sm text-center">
        <SteamRays draw className="mx-auto mb-4 h-16 w-auto sm:h-24 [@media(max-height:560px)]:h-12" />

        <h1 className="mb-1 text-3xl font-bold leading-tight text-foreground">Prisijunkite prie veiklos</h1>
        <p className="mb-5 text-base text-muted-foreground">Įveskite vedėjo parodytą kodą arba nuskaitykite QR kodą. Paskyros nereikia.</p>

        <div className="space-y-4 rounded-2xl border border-border bg-white p-5">
          <form onSubmit={handleSubmit} className="space-y-3">
            <label htmlFor={codeId} className="block text-left text-base font-bold text-foreground">
              Veiklos kodas
            </label>
            <Input
              id={codeId}
              ref={inputRef}
              value={code}
              onChange={(e) => {
                cancelCheck()
                setError(null)
                setCode(e.target.value.toUpperCase().replace(/\s/g, "").slice(0, CODE_LENGTH))
              }}
              placeholder="KODAS"
              className="h-14 border-2 border-foreground/25 bg-white text-center font-mono text-2xl font-bold tracking-[0.3em] text-foreground aria-[invalid=true]:border-destructive md:text-2xl"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="go"
              aria-invalid={Boolean(error && error !== "connection")}
              aria-describedby={`${codeId}-help${error ? ` ${codeId}-error` : ""}`}
            />
            <p id={`${codeId}-help`} className="text-left text-sm text-muted-foreground">
              Kodą sudaro 6 ženklai. Jį rasite vedėjo ekrane.
            </p>
            {error && (
              <p id={`${codeId}-error`} role="alert" className="rounded-lg bg-destructive/5 p-3 text-left text-sm font-semibold text-destructive">
                {errors[error]}
              </p>
            )}
            <Button type="submit" aria-disabled={checking || undefined} aria-busy={checking} className={PRIMARY_BUTTON}>
              {checking ? "Tikrinamas kodas…" : "Tęsti"}
              {!checking && <ArrowRight aria-hidden="true" />}
            </Button>
          </form>

          <div className="flex items-center gap-3 text-sm text-muted-foreground" aria-hidden="true">
            <span className="h-px flex-1 bg-border" />
            arba
            <span className="h-px flex-1 bg-border" />
          </div>

          <QRScanner onScan={handleQRScan} />
        </div>

        <a href="https://kusteam.app/prisijungti" className={`mt-3 ${TEXT_BUTTON}`}>
          Rinktis kitą veiklą
        </a>
        <div className="mt-1 text-sm text-muted-foreground">
          <a href="https://kusteam.app/veiklos" className="inline-flex min-h-11 items-center underline underline-offset-4">
            Grįžti į veiklų katalogą
          </a>
          <p>STEAM LT Klaipėda &middot; Klaipėdos universitetas &middot; <PrivacyLink /></p>
        </div>
      </div>
    </main>
  )
}

"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { Check, ChevronDown, Copy, Music2 } from "lucide-react"
import { SteamLogo } from "@/components/steam-logo"
import { Button } from "@/components/ui/button"

export type LabLocale = "lt" | "en"
export type LabText = (lt: string, en: string) => string

export function useLabLocale() {
  const [locale, setLocale] = useState<LabLocale>("lt")
  useEffect(() => {
    try { if (localStorage.getItem("music-lab:locale") === "en") setLocale("en") } catch { /* Optional preference. */ }
  }, [])
  const chooseLocale = (next: LabLocale) => {
    setLocale(next)
    try { localStorage.setItem("music-lab:locale", next) } catch { /* The activity still works. */ }
  }
  const t: LabText = (lt, en) => locale === "lt" ? lt : en
  return { locale, chooseLocale, t }
}

export function LanguageSwitch({ locale, onChange }: { locale: LabLocale; onChange: (locale: LabLocale) => void }) {
  return <div className="inline-flex shrink-0 rounded-full border border-input p-1" role="group" aria-label="Language / Kalba">
    {(["lt", "en"] as const).map((lang) => <button key={lang} type="button" aria-pressed={lang === locale} onClick={() => onChange(lang)} className={`min-h-11 min-w-11 rounded-full px-3 text-sm font-semibold ${lang === locale ? "bg-steam-dark text-white" : "text-steam-dark hover:bg-muted"}`}>{lang.toUpperCase()}</button>)}
  </div>
}

export function PublicLabHeader({ locale, onChange }: { locale: LabLocale; onChange: (locale: LabLocale) => void }) {
  return <header className="border-b bg-white">
    <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
      <Link href="/musiclab" aria-label="Music Lab"><SteamLogo size="small" /></Link>
      <LanguageSwitch locale={locale} onChange={onChange} />
    </div>
  </header>
}

export function LabEyebrow() {
  return <p className="mb-3 inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.13em]"><Music2 aria-hidden="true" className="h-5 w-5" /> KU STEAM · Music Lab</p>
}

export function LabNotice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${error ? "border-destructive/40 bg-destructive/5 text-destructive" : "border-border bg-muted text-foreground"}`}>{children}</p>
}

export function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) {
  return <div className="space-y-2">
    <label htmlFor={htmlFor} className="block text-sm font-semibold text-steam-dark">{label}</label>
    {hint && <p className="text-sm leading-relaxed text-muted-foreground">{hint}</p>}
    {children}
  </div>
}

export function LabSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <div className="relative"><select {...props} className={`min-h-11 w-full appearance-none rounded-md border border-input bg-white py-2 pl-3 pr-9 text-base text-foreground disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70 ${props.className ?? ""}`} /><ChevronDown className="pointer-events-none absolute right-3 top-3.5 h-4 w-4" aria-hidden="true" /></div>
}

export function StatusText({ status, t }: { status: "submitted" | "generating" | "ready"; t: LabText }) {
  const names = { submitted: t("Pateikta vedėjui", "Submitted"), generating: t("Generuojama SUNO", "Generating in SUNO"), ready: t("Paruošta perklausai", "Ready to listen") }
  return <span className={`inline-flex rounded-full px-3 py-1 text-sm font-semibold ${status === "ready" ? "bg-primary/20 text-steam-dark" : status === "generating" ? "bg-highlight/30 text-steam-dark" : "bg-muted text-foreground"}`}>{names[status]}</span>
}

export function CopyButton({ value, label, t }: { value: string; label: string; t: LabText }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return <div className="space-y-1">
    <Button type="button" variant="outline" onClick={async () => {
      try { await navigator.clipboard.writeText(value); setCopied(true); setFailed(false) }
      catch { setFailed(true) }
    }}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? t("Nukopijuota", "Copied") : label}</Button>
    {failed && <p role="alert" className="max-w-xs text-sm text-destructive">{t("Kopijuoti nepavyko. Pažymėkite tekstą apačioje ir nukopijuokite ranka.", "Copy failed. Select the text below and copy it manually.")}</p>}
  </div>
}

const englishErrors: Record<string, string> = {
  origin: "Requests from another website are not allowed.",
  body_too_large: "The submission is too large. Shorten it and try again.",
  validation: "Check the required fields, activity code and text lengths.",
  setup_required: "Music Lab is not ready yet. Ask the facilitator to finish the setup.",
  music_session_missing: "Activity not found. Check the code shown by the facilitator.",
  music_session_closed: "The facilitator closed this session. New submissions are no longer accepted.",
  music_session_full: "All five teams have joined. Please ask the facilitator for help.",
  music_name_taken: "This team name is already in use. Choose another name.",
  music_team_unauthorized: "Team access does not match this activity. Return using the browser you joined with.",
  music_already_submitted: "This version has already been submitted. Refresh the page to see it.",
  music_v1_not_ready: "Wait for the first version's song before creating V2.",
  music_invalid_experiment: "Change only the selected parameter in V2 and keep the other fields unchanged.",
  forbidden: "An active facilitator account and completed registration are required.",
  unauthorized: "Sign in using your facilitator account.",
  not_found: "This activity or song was not found, or you do not have access.",
  rate_limit: "Too many requests. Wait a minute and try again.",
  retry: "The service is temporarily unavailable. Please try again.",
}

export async function labRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { "Content-Type": "application/json", ...init?.headers } })
  let result: T & { error?: string; code?: string }
  try { result = await response.json() }
  catch { throw new Error("Serveris neatsakė. Bandykite dar kartą. / Server unavailable. Please try again.") }
  if (!response.ok) {
    let english = false
    try { english = localStorage.getItem("music-lab:locale") === "en" } catch { /* Default Lithuanian remains available. */ }
    throw new Error(english ? englishErrors[result.code ?? ""] ?? "Could not complete the request. Please try again." : result.error ?? "Nepavyko. Bandykite dar kartą.")
  }
  return result
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Nepavyko. Bandykite dar kartą. / Please try again."
}

export const tokenKey = (code: string) => `music-lab:${code}:token`
export const draftKey = (code: string, version: number) => `music-lab:${code}:draft:${version}`

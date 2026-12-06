"use client"

import { useEffect, useRef } from "react"
import { usePathname } from "next/navigation"
import { classroomRoute, referrerKind } from "@/lib/analytics/routes"

/** No cookies, storage, visitor identity, interaction recording or third-party SDK. */
export function AnalyticsPageview({ enabled }: { enabled: boolean }) {
  const pathname = usePathname()
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (!enabled || !pathname || last.current === pathname || navigator.doNotTrack === "1" ||
      (window as Window & { doNotTrack?: string }).doNotTrack === "1" ||
      (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true) return
    last.current = pathname
    const routeKey = classroomRoute(pathname)
    if (!routeKey || typeof crypto.randomUUID !== "function") return
    const device = window.innerWidth < 768 ? "mobile" : window.innerWidth < 1024 ? "tablet" : "desktop"
    const language = document.documentElement.lang.split("-")[0]
    const body = JSON.stringify({
      eventId: crypto.randomUUID(), eventName: "page_view", routeKey,
      locale: language === "lt" || language === "en" ? language : "unknown",
      device, referrerKind: referrerKind(document.referrer),
    })
    void fetch("/api/analytics/pageview", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", keepalive: true,
    }).catch(() => undefined)
  }, [enabled, pathname])
  return null
}

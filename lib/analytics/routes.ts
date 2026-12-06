/** Literal categories only. No path, activity code, token or identifier leaves the browser. */
export const CLASSROOM_ROUTES = [
  "home", "teacher_login", "participant_join", "participant_activity", "participant_return",
  "leaderboard", "teacher_dashboard", "activity_editor", "activity_analytics", "activity_report",
  "activity_live", "activity_details", "lesson_plans", "library", "prepared_activities",
  "teacher_guide", "administration", "privacy", "onboarding", "account_status",
] as const

export function classroomRoute(pathname: string): (typeof CLASSROOM_ROUTES)[number] | null {
  if (pathname === "/") return "home"
  if (["/vedejui", "/auth/login"].includes(pathname)) return "teacher_login"
  if (["/prisijungti", "/play"].includes(pathname)) return "participant_join"
  if (/^\/play\/[^/]+\/leaderboard\/?$/.test(pathname)) return "leaderboard"
  if (/^\/play\/[^/]+\/grizti\/?$/.test(pathname)) return "participant_return"
  if (/^\/play\/[^/]+(?:\/play)?\/?$/.test(pathname)) return "participant_activity"
  if (pathname === "/dashboard") return "teacher_dashboard"
  if (pathname === "/games/new" || /^\/games\/[^/]+\/builder\/?$/.test(pathname)) return "activity_editor"
  if (/^\/games\/[^/]+\/analytics\/?$/.test(pathname)) return "activity_analytics"
  if (/^\/games\/[^/]+\/report\/?$/.test(pathname)) return "activity_report"
  if (/^\/games\/[^/]+\/live\/?$/.test(pathname)) return "activity_live"
  if (/^\/games\/[^/]+(?:\/lesson)?\/?$/.test(pathname)) return "activity_details"
  if (/^\/lesson-plans(?:\/|$)/.test(pathname)) return "lesson_plans"
  if (/^\/library(?:\/|$)/.test(pathname)) return "library"
  if (/^\/paruostos-veiklos(?:\/|$)/.test(pathname)) return "prepared_activities"
  if (pathname === "/gidas") return "teacher_guide"
  if (/^\/admin(?:\/|$)/.test(pathname)) return "administration"
  if (pathname === "/privatumas") return "privacy"
  if (pathname === "/onboarding") return "onboarding"
  if (pathname === "/laukia") return "account_status"
  // Authentication callbacks, password resets and request-token URLs are omitted.
  return null
}

export function referrerKind(referrer: string): "direct" | "internal" | "search" | "social" | "other" {
  if (!referrer) return "direct"
  try {
    const host = new URL(referrer).hostname.toLowerCase()
    if (host === "kusteam.app" || host.endsWith(".kusteam.app")) return "internal"
    if (/^(www\.)?(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com)$/.test(host)) return "search"
    if (/^(www\.|m\.|l\.)?(facebook\.com|instagram\.com|linkedin\.com|t\.co|x\.com)$/.test(host)) return "social"
  } catch { /* Invalid referrers have no identifying value. */ }
  return "other"
}

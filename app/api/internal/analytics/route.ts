import { createAdminClient } from "@/lib/supabase/admin"
import { analyticsConfig } from "@/lib/analytics/config"
import { loadClassroomSnapshot } from "@/lib/analytics/snapshot"
import { AnalyticsInputError, parsePeriod, verifySignedRequest } from "@/lib/analytics/transport"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const headers = { "Cache-Control": "private, no-store" }

/** Dedicated scoped service grant. Browser roles never authorize this endpoint. */
export async function GET(request: Request) {
  const config = analyticsConfig()
  if (!config.enabled || !config.secret || config.secret.length < 32) {
    return Response.json({ error: "analytics_not_configured" }, { status: 503, headers })
  }
  if (!verifySignedRequest(request, { product: "classroom", secret: config.secret })) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers })
  }
  try {
    const period = parsePeriod(request.url)
    const snapshot = await loadClassroomSnapshot(createAdminClient(), period)
    return Response.json(snapshot, { headers })
  } catch (error) {
    return Response.json({ error: error instanceof AnalyticsInputError ? "invalid_period" : "source_unavailable" }, {
      status: error instanceof AnalyticsInputError ? error.status : 503, headers,
    })
  }
}

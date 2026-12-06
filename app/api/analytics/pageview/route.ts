import { analyticsConfig } from "@/lib/analytics/config"
import { CLASSROOM_ROUTES } from "@/lib/analytics/routes"
import { relayPageview } from "@/lib/analytics/transport"

export const runtime = "nodejs"

export function POST(request: Request) {
  return relayPageview(request, { ...analyticsConfig(), product: "classroom", routes: CLASSROOM_ROUTES })
}

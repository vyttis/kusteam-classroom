export function analyticsConfig() {
  const enabled = process.env.KUSTEAM_ANALYTICS_ENABLED === "true"
  const secret = process.env.KUSTEAM_ANALYTICS_KEY
  // An explicit override is for non-Vercel hosting, never for a Vercel preview.
  const environment = process.env.VERCEL_ENV
    ? process.env.VERCEL_ENV === "production" ? "production" : "test"
    : process.env.KUSTEAM_ANALYTICS_ENVIRONMENT === "production" ? "production" : "test"
  return {
    enabled, secret, environment,
    hub: process.env.KUSTEAM_ANALYTICS_HUB,
    trafficEnabled: enabled && environment === "production" && !!secret && secret.length >= 32,
  } as const
}

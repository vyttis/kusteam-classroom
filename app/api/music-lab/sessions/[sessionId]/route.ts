import { changeMusicSession, musicRoute, musicSnapshot } from "@/lib/music-lab/server"

export const dynamic = "force-dynamic"
type Context = { params: Promise<{ sessionId: string }> }
export async function GET(_request: Request, context: Context) {
  return musicRoute(async () => musicSnapshot((await context.params).sessionId))
}
export async function PATCH(request: Request, context: Context) {
  return musicRoute(async () => changeMusicSession(request, (await context.params).sessionId), request)
}

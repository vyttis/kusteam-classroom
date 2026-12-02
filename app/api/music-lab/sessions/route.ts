import { createMusicSession, listMusicSessions, musicRoute } from "@/lib/music-lab/server"

export const dynamic = "force-dynamic"
export const GET = () => musicRoute(listMusicSessions)
export const POST = (request: Request) => musicRoute(() => createMusicSession(request), request)

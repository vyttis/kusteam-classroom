import { musicRoute, musicState } from "@/lib/music-lab/server"

export const dynamic = "force-dynamic"
export const GET = (request: Request) => musicRoute(() => musicState(request))

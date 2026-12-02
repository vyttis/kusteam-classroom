import { joinMusic, musicRoute } from "@/lib/music-lab/server"

export const POST = (request: Request) => musicRoute(() => joinMusic(request), request)

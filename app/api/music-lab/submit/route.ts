import { musicRoute, submitMusic } from "@/lib/music-lab/server"

export const POST = (request: Request) => musicRoute(() => submitMusic(request), request)

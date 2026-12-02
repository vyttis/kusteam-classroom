import { musicRoute, reflectMusic } from "@/lib/music-lab/server"

export const POST = (request: Request) => musicRoute(() => reflectMusic(request), request)

import { musicRoute, updateMusicSubmission } from "@/lib/music-lab/server"

type Context = { params: Promise<{ submissionId: string }> }
export async function PATCH(request: Request, context: Context) {
  return musicRoute(async () => updateMusicSubmission(request, (await context.params).submissionId), request)
}

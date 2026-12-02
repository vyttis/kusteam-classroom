import type { Metadata } from "next"
import { MusicLabDashboard } from "@/components/music-lab/teacher"

export const metadata: Metadata = { title: "Music Lab · Sesijos valdymas", robots: { index: false, follow: false } }

export default async function MusicLabSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  return <MusicLabDashboard key={sessionId} sessionId={sessionId} />
}

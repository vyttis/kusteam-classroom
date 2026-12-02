import type { Metadata } from "next"
import { MusicLabSessions } from "@/components/music-lab/teacher"

export const metadata: Metadata = { title: "Music Lab · Vedėjui", robots: { index: false, follow: false } }

export default function MusicLabFacilitatorPage() {
  return <MusicLabSessions />
}

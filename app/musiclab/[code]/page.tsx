import type { Metadata } from "next"
import { MusicLabStudent } from "@/components/music-lab/student"

export const metadata: Metadata = { title: "Komandos studija · Music Lab", robots: { index: false, follow: false } }

export default async function MusicLabTeamPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  return <MusicLabStudent code={code.toUpperCase()} />
}

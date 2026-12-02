import type { Metadata } from "next"
import { MusicLabEntry } from "@/components/music-lab/entry"

export const metadata: Metadata = {
  title: "Music Lab · Kalėdinių giesmių kūryba",
  description: "KU STEAM komandinė muzikos kūrybos veikla: originalus tekstas, muzikiniai sprendimai ir vieno parametro eksperimentas.",
}

export default async function MusicLabPage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const { session } = await searchParams
  return <MusicLabEntry initialCode={typeof session === "string" ? session.slice(0, 8) : ""} />
}

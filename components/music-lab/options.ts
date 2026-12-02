import type { ChangedParameter } from "@/lib/music-lab/domain"
import type { LabText } from "./ui"

const labels: Record<string, readonly [string, string]> = {
  choral: ["Chorinė giesmė", "Choral carol"], pop: ["Popmuzika", "Pop"], cinematic: ["Kinematografinė", "Cinematic"], folk: ["Lietuviškas folkloras", "Lithuanian folk"], electronic: ["Elektroninė", "Electronic"],
  mixed_choir: ["Mišrus choras", "Mixed choir"], female: ["Moteriškas vokalas", "Female lead"], male: ["Vyriškas vokalas", "Male lead"], duet: ["Duetas", "Duet"],
  hopeful: ["Viltinga", "Hopeful"], joyful: ["Džiaugsminga", "Joyful"], calm: ["Rami", "Calm"], nostalgic: ["Nostalgiška", "Nostalgic"], epic: ["Epinė", "Epic"],
  piano: ["Fortepijonas", "Piano"], acoustic_guitar: ["Akustinė gitara", "Acoustic guitar"], strings: ["Styginiai", "Strings"], bells: ["Varpeliai", "Bells"], synth: ["Sintezatoriai", "Synthesizers"], drums: ["Būgnai", "Drums"], organ: ["Vargonai", "Organ"], kankles: ["Kanklės", "Kankles"],
  genre: ["Žanras", "Genre"], tempo: ["Tempas", "Tempo"], vocal: ["Vokalas", "Vocal"], instruments: ["Instrumentai", "Instruments"], mood: ["Nuotaika", "Mood"], instructions: ["Papildomos instrukcijos", "Additional instructions"], style_prompt: ["Style instrukcija", "Style prompt"],
}

export const optionLabel = (value: string, t: LabText) => labels[value] ? t(...labels[value]) : value
export const parameterLabel = (value: ChangedParameter, t: LabText) => optionLabel(value, t)

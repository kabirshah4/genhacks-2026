// From raw audio to saved things: a hum becomes a take + a new disc; a beatbox or bass
// take can replace a disc's drums or bass line.

import { analyzeDrums, analyzePitched, arrange } from '@/engine/analyze.ts'
import type { StyleId } from '@/engine/styles.ts'
import type { DrumHit, Note } from '@/engine/types.ts'
import { getLibrary, saveDisc, saveTake, uid, updateDisc, type Disc, type Take } from './library.ts'
import { BARS, encodeWav, peaksOf } from './music.ts'

const nextTitle = () => `take ${String(getLibrary().takes.length + 1).padStart(2, '0')}`

async function keepTake(kind: Take['kind'], samples: Float32Array, sr: number, summary: string, extra: Partial<Take>, title = nextTitle()) {
  const take: Take = { id: uid('take'), title, kind, seconds: Math.round(samples.length / sr), peaks: peaksOf(samples), summary, createdAt: Date.now(), ...extra }
  await saveTake(take, encodeWav(samples, sr))
  return take
}

/** A hum that was heard and saved as a take, waiting for you to pick its genre. */
export type HeardHum = {
  melody: Note[]
  bpm: number // the tempo it was hummed at
  title: string
  takeId?: string
  keyName: string
  seed: number // groove variation; the preview and the burned disc use the same one
  heardAt: number
}

export function heardFrom(melody: Note[], o: { bpm: number; title: string; takeId?: string; heardAt?: number }): HeardHum {
  const song = arrange(melody, [], { bpm: o.bpm, bars: BARS })
  return { melody, bpm: o.bpm, title: o.title, takeId: o.takeId, keyName: song.key.name, seed: Math.floor(Math.random() * 1000), heardAt: o.heardAt ?? Date.now() }
}

/** Analyse a hum and keep the take. Returns null if no notes were heard (the take is kept anyway). */
export async function hearHum(samples: Float32Array, sr: number, gridStart: number, o: { bpm: number; title?: string }): Promise<HeardHum | null> {
  const melody = analyzePitched(samples, sr, { bpm: o.bpm, bars: BARS }, gridStart)
  if (!melody.length) {
    // keep it anyway, so you can play back what the mic actually picked up
    await keepTake('hum', samples, sr, 'nothing heard', { notes: [], bpm: o.bpm })
    return null
  }
  const heard = heardFrom(melody, { bpm: o.bpm, title: o.title ?? nextTitle() })
  const take = await keepTake('hum', samples, sr, `${melody.length} notes · ${heard.keyName}`, { notes: melody, bpm: o.bpm }, heard.title)
  return { ...heard, takeId: take.id, heardAt: take.createdAt }
}

/** Analyse a hum; if it has notes, save the take and burn a new disc straight away. Returns null if nothing was heard. */
export async function burnHum(samples: Float32Array, sr: number, gridStart: number, o: { bpm: number; style: StyleId; title?: string }): Promise<Disc | null> {
  const heard = await hearHum(samples, sr, gridStart, o)
  return heard && burnNotes(heard.melody, { ...o, title: heard.title, takeId: heard.takeId })
}

/** Burn a disc from notes you already have (e.g. a saved hum take). */
export async function burnNotes(melody: Note[], o: { bpm: number; style: StyleId; title: string; takeId?: string; seed?: number }): Promise<Disc> {
  const disc: Disc = { id: uid('disc'), title: o.title, style: o.style, bpm: o.bpm, seed: o.seed ?? Math.floor(Math.random() * 1000), melody, takeId: o.takeId, playlists: [], createdAt: Date.now() }
  await saveDisc(disc)
  return disc
}

/** A beatbox take: saved, and (if given) used as that disc's drums. */
export async function keepBeatbox(samples: Float32Array, sr: number, gridStart: number, bpm: number, discId?: string): Promise<DrumHit[]> {
  const hits = analyzeDrums(samples, sr, { bpm, bars: BARS }, gridStart)
  if (!hits.length) return hits
  await keepTake('beatbox', samples, sr, `${hits.length} hits`, { hits, bpm })
  if (discId) await updateDisc(discId, { drums: hits })
  return hits
}

/** A hummed bass line: saved, and (if given) used as that disc's bass. */
export async function keepBass(samples: Float32Array, sr: number, gridStart: number, bpm: number, discId?: string): Promise<Note[]> {
  const bass = analyzePitched(samples, sr, { bpm, bars: BARS }, gridStart)
  if (!bass.length) return bass
  await keepTake('bass', samples, sr, `${bass.length} notes`, { notes: bass, bpm })
  if (discId) await updateDisc(discId, { bass })
  return bass
}

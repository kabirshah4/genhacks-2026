// High-level entry points used by the app.

import { trackPitch } from './pitch.ts'
import { segmentNotes, quantize } from './melody.ts'
import { detectOnsets, quantizeHits } from './drums.ts'
import { detectKey, snapToScale } from './key.ts'
import { pickChords } from './chords.ts'
import type { Chord, DrumHit, Grid, Key, Note } from './types.ts'

export type Role = 'drums' | 'bass' | 'melody'

/** Raw pitched take, before key snapping. */
export function analyzePitched(samples: Float32Array, sr: number, grid: Grid, gridStart: number): Note[] {
  const frames = trackPitch(samples, sr)
  return quantize(segmentNotes(frames), grid, gridStart)
}

export function analyzeDrums(samples: Float32Array, sr: number, grid: Grid, gridStart: number): DrumHit[] {
  return quantizeHits(detectOnsets(samples, sr), grid, gridStart)
}

export type Song = {
  key: Key
  melody: Note[]
  bass: Note[]
  chords: Chord[]
}

/** Shared key from bass + melody, snap both to it, move bass into a bass register, pick chords. */
export function arrange(melodyRaw: Note[], bassRaw: Note[], grid: Grid): Song {
  const weighted: Array<[number, number]> = [...melodyRaw, ...bassRaw].map((n) => [n.rawMidi, n.length])
  const key = detectKey(weighted)
  const melody = melodyRaw.map((n) => ({ ...n, midi: snapToScale(n.rawMidi, key) }))
  const bass = bassRaw.map((n) => ({ ...n, midi: toBassRegister(snapToScale(n.rawMidi, key)) }))
  const chords = pickChords(melody.length ? melody : bass, key, grid.bars)
  return { key, melody, bass, chords }
}

/** Move a note by octaves into E1–E3 (MIDI 28–52), wherever it was hummed. */
function toBassRegister(midi: number): number {
  let m = midi
  while (m > 52) m -= 12
  while (m < 28) m += 12
  return m
}

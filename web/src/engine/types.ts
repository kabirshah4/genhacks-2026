// Shared types for the Ghost Band engine. Pure data, no browser APIs.

export type Grid = {
  bpm: number
  bars: number
}

export const STEPS_PER_BEAT = 4
export const BEATS_PER_BAR = 4
export const STEPS_PER_BAR = STEPS_PER_BEAT * BEATS_PER_BAR

export const stepSeconds = (g: Grid) => 60 / g.bpm / STEPS_PER_BEAT
export const barSeconds = (g: Grid) => stepSeconds(g) * STEPS_PER_BAR
export const totalSteps = (g: Grid) => g.bars * STEPS_PER_BAR

/** A pitched note snapped to the grid. */
export type Note = {
  step: number // start, in 16th notes from bar 1
  length: number // in 16th notes
  midi: number // snapped MIDI pitch
  rawMidi: number // median detected pitch before snapping (for debugging)
}

export type DrumType = 'kick' | 'snare' | 'hat'
export const DRUM_TYPES: DrumType[] = ['kick', 'snare', 'hat']

export type DrumHit = {
  step: number // may be fractional (e.g. 32nd-note hi-hat rolls)
  type: DrumType
  velocity?: number // 0-1, default 0.8
  offset?: number // microtiming, fraction of a 16th (learned from real drummers)
}

/** A voiced chord placed on the grid (style decides rhythm + voicing). */
export type ChordEvent = {
  step: number
  length: number
  midis: number[]
}

export type Key = {
  tonic: number // pitch class 0-11, C = 0
  mode: 'major' | 'minor'
  name: string // e.g. "A minor"
}

export type Chord = {
  bar: number
  rootPc: number
  pcs: number[] // pitch classes of the triad
  name: string // e.g. "Am"
}

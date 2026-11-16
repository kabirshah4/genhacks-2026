// Every tuning knob of the hum → notes engine, in one place.
// DEFAULTS are the hand-picked values; tuned.json holds values fitted on real singing
// (scripts/train-engine.ts, vocadito dataset, CC BY 4.0) and wins when present.

import tuned from './tuned.json' with { type: 'json' }

export type HumParams = {
  /** YIN aperiodicity threshold: higher accepts breathier, less periodic frames as pitched. */
  yinThreshold: number
  /** Frames quieter than this fraction of the take's loudest frame count as silence. */
  gateRatio: number
  /** Absolute silence floor (RMS), for takes that are silent throughout. */
  gateFloor: number
  /** Median smoothing half-width in 10 ms frames (2 → 5-frame median). */
  medianHalf: number
  /** Shortest segment kept as a note, seconds. */
  minNoteSec: number
  /** A pitch move bigger than this (semitones)… */
  jumpSemitones: number
  /** …held for this many frames starts a new note. */
  jumpFrames: number
  /** A volume dip below this fraction of the note's peak re-articulates ("da-da"). */
  rearticulate: number
  /** 1 = pull a note that jumped about an octave away from its neighbours back (low voices trip YIN). */
  octaveFix: number
}

export const DEFAULTS: HumParams = {
  yinThreshold: 0.15,
  gateRatio: 0.08,
  gateFloor: 0.004,
  medianHalf: 2,
  minNoteSec: 0.07,
  jumpSemitones: 0.8,
  jumpFrames: 3,
  rearticulate: 0.3,
  octaveFix: 0,
}

export const PARAMS: HumParams = { ...DEFAULTS, ...(tuned as Partial<HumParams>) }

// Key detection (Krumhansl-Schmuckler) and scale snapping.

import type { Key } from './types.ts'

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

export const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11]
export const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10]

export const scalePcs = (k: Key) => (k.mode === 'major' ? MAJOR_STEPS : MINOR_STEPS).map((s) => (s + k.tonic) % 12)

export const makeKey = (tonic: number, mode: 'major' | 'minor'): Key => ({
  tonic,
  mode,
  name: `${NOTE_NAMES[tonic]} ${mode}`,
})

/** weighted pitches: [fractional midi, weight] pairs */
export function detectKey(weighted: Array<[number, number]>): Key {
  const hist = new Array(12).fill(0)
  for (const [m, w] of weighted) hist[((Math.round(m) % 12) + 12) % 12] += w
  if (hist.every((v) => v === 0)) return makeKey(0, 'major')

  let best = makeKey(0, 'major')
  let bestScore = -Infinity
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as const) {
      const profile = mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE
      const rotated = hist.map((_, i) => profile[(i - tonic + 12) % 12])
      const score = correlation(hist, rotated)
      if (score > bestScore) {
        bestScore = score
        best = makeKey(tonic, mode)
      }
    }
  }
  return best
}

/** Snap a fractional MIDI pitch to the nearest note in the key's scale. */
export function snapToScale(midi: number, key: Key): number {
  const pcs = scalePcs(key)
  let best = Math.round(midi)
  let bestDist = Infinity
  for (let cand = Math.floor(midi) - 2; cand <= Math.ceil(midi) + 2; cand++) {
    if (!pcs.includes(((cand % 12) + 12) % 12)) continue
    const dist = Math.abs(cand - midi)
    if (dist < bestDist) {
      bestDist = dist
      best = cand
    }
  }
  // Only snap when the singer was reasonably close; otherwise trust the chromatic note.
  return bestDist <= 0.75 ? best : Math.round(midi)
}

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length
  const mb = b.reduce((s, v) => s + v, 0) / b.length
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb)
    da += (a[i] - ma) ** 2
    db += (b[i] - mb) ** 2
  }
  return num / Math.sqrt(da * db || 1)
}

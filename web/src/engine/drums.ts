// Beatbox → drum hits.
//
// Onsets come from jumps in short-time energy. Each hit is classified by its
// sound "shape" in the first ~25 ms:
//   kick  = most energy is low (boomy "b")
//   hat   = bright, energy high up ("ts")
//   snare = in between, noisy ("k" / "pf")
// Thresholds are deliberately simple; tune them on real recordings.

import { magnitudeSpectrum } from './dsp.ts'
import { type DrumHit, type DrumType, type Grid, stepSeconds, totalSteps } from './types.ts'

export type Onset = { time: number; brightnessHz: number; lowRatio: number; type: DrumType }

export function detectOnsets(x: Float32Array, sr: number): Onset[] {
  const hop = Math.round(sr * 0.005)
  const win = hop * 2
  const energy: number[] = []
  for (let i = 0; i + win < x.length; i += hop) {
    let s = 0
    for (let j = 0; j < win; j++) s += x[i + j] * x[i + j]
    energy.push(Math.log10(s / win + 1e-10))
  }
  if (energy.length === 0) return []
  const peak = Math.max(...energy)

  // novelty: rise above the recent minimum
  const novelty = energy.map((e, i) => {
    let lo = e
    for (let k = 1; k <= 4; k++) if (i - k >= 0) lo = Math.min(lo, energy[i - k])
    return e - lo
  })

  const minGapFrames = Math.round(0.07 / 0.005)
  const onsets: Onset[] = []
  let last = -Infinity
  for (let i = 1; i < novelty.length - 1; i++) {
    const isPeak = novelty[i] >= novelty[i - 1] && novelty[i] > novelty[i + 1]
    // 0.8 in log10 energy ≈ 8x jump; loud enough relative to the take (within 30 dB of peak)
    if (!isPeak || novelty[i] < 0.8 || energy[i] < peak - 3) continue
    if (i - last < minGapFrames) continue
    last = i
    // back up to the start of the rise so timing lands on the attack
    let a = i
    while (a > 0 && energy[a - 1] < energy[a] && i - a < 4) a--
    onsets.push(classify(x, sr, a * hop))
  }
  return onsets
}

function classify(x: Float32Array, sr: number, start: number): Onset {
  const size = sr > 32000 ? 1024 : 512
  const mag = magnitudeSpectrum(x, start, size)
  const binHz = sr / size
  let total = 0
  let low = 0
  for (let i = 1; i < mag.length; i++) {
    const p = mag[i] * mag[i]
    total += p
    if (i * binHz < 250) low += p
  }
  // Median frequency: half the energy sits below it. More robust than the
  // spectral centroid, which a little high-frequency noise drags upward.
  let acc = 0
  let medianHz = 0
  for (let i = 1; i < mag.length; i++) {
    acc += mag[i] * mag[i]
    if (acc >= total / 2) {
      medianHz = i * binHz
      break
    }
  }
  const lowRatio = total > 0 ? low / total : 0
  let type: DrumType
  if (lowRatio > 0.45 || medianHz < 400) type = 'kick'
  else if (medianHz > 5000) type = 'hat'
  else type = 'snare'
  return { time: start / sr, brightnessHz: medianHz, lowRatio, type }
}

export function quantizeHits(onsets: Onset[], grid: Grid, gridStart: number): DrumHit[] {
  const sd = stepSeconds(grid)
  const max = totalSteps(grid)
  const byStep = new Map<number, DrumHit>()
  for (const o of onsets) {
    const step = Math.round((o.time - gridStart) / sd)
    if (step < 0 || step >= max) continue
    // one hit per step per type
    byStep.set(step * 3 + ['kick', 'snare', 'hat'].indexOf(o.type), { step, type: o.type })
  }
  return [...byStep.values()].sort((a, b) => a.step - b.step)
}

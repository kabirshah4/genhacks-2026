// Monophonic pitch tracking with YIN. Hums are one note at a time, so a classic
// time-domain tracker is fast and robust here (no model download needed).

import { resample, rms, freqToMidi } from './dsp.ts'

export type PitchFrame = {
  time: number // seconds from start of buffer
  midi: number | null // fractional MIDI, null when unvoiced
  rms: number
}

const ANALYSIS_SR = 16000
const MIN_F = 65 // ~C2, low enough for hummed bass
const MAX_F = 1000

export function trackPitch(input: Float32Array, sampleRate: number): PitchFrame[] {
  const x = resample(input, sampleRate, ANALYSIS_SR)
  const sr = ANALYSIS_SR
  const tauMin = Math.floor(sr / MAX_F)
  const tauMax = Math.ceil(sr / MIN_F)
  const W = Math.round(sr * 0.03) // integration window
  const hop = Math.round(sr * 0.01) // 10 ms frames
  const d = new Float64Array(tauMax + 1)

  const frames: PitchFrame[] = []
  let peakRms = 0
  for (let start = 0; start + W + tauMax < x.length; start += hop) {
    const r = rms(x, start, W + tauMax)
    peakRms = Math.max(peakRms, r)
    frames.push({ time: (start + (W + tauMax) / 2) / sr, midi: yin(x, start, W, tauMin, tauMax, d, sr), rms: r })
  }

  // Silence gate relative to the loudest part of the take.
  const gate = Math.max(0.004, peakRms * 0.08)
  for (const f of frames) if (f.rms < gate) f.midi = null

  return medianSmooth(frames)
}

function yin(
  x: Float32Array,
  start: number,
  W: number,
  tauMin: number,
  tauMax: number,
  d: Float64Array,
  sr: number,
): number | null {
  // difference function
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0
    for (let i = 0; i < W; i++) {
      const diff = x[start + i] - x[start + i + tau]
      s += diff * diff
    }
    d[tau] = s
  }
  // cumulative mean normalized difference
  d[0] = 1
  let running = 0
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau]
    d[tau] = running > 0 ? (d[tau] * tau) / running : 1
  }
  const threshold = 0.15
  let tau = -1
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++
      tau = t
      break
    }
  }
  if (tau < 0) return null
  // parabolic interpolation
  let better = tau
  if (tau > 1 && tau < tauMax) {
    const a = d[tau - 1]
    const b = d[tau]
    const c = d[tau + 1]
    const denom = a + c - 2 * b
    if (denom !== 0) better = tau + (a - c) / (2 * denom)
  }
  return freqToMidi(sr / better)
}

/** 5-frame median on voiced pitch to kill octave blips and jitter. */
function medianSmooth(frames: PitchFrame[]): PitchFrame[] {
  const out = frames.map((f) => ({ ...f }))
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].midi === null) continue
    const win: number[] = []
    for (let j = i - 2; j <= i + 2; j++) {
      const m = frames[j]?.midi
      if (m != null) win.push(m)
    }
    win.sort((a, b) => a - b)
    out[i].midi = win[win.length >> 1]
  }
  return out
}

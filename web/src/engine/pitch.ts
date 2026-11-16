// Monophonic pitch tracking with YIN. Hums are one note at a time, so a classic
// time-domain tracker is fast and robust here (no model download needed).

import { resample, rms, freqToMidi } from './dsp.ts'
import { PARAMS, type HumParams } from './params.ts'

export type PitchFrame = {
  time: number // seconds from start of buffer
  midi: number | null // fractional MIDI, null when unvoiced
  rms: number
}

const ANALYSIS_SR = 16000
const MIN_F = 65 // ~C2, low enough for hummed bass
const MAX_F = 1000

/** One analysis frame before gating/smoothing: a pitch per YIN threshold tried. */
export type RawFrame = { time: number; rms: number; midi: Array<number | null> }

export function trackPitch(input: Float32Array, sampleRate: number, p: HumParams = PARAMS): PitchFrame[] {
  return finishPitch(rawPitch(input, sampleRate, [p.yinThreshold]), 0, p)
}

/** The expensive part (YIN), run once for several thresholds so training can reuse it. */
export function rawPitch(input: Float32Array, sampleRate: number, thresholds: number[]): RawFrame[] {
  const x = resample(input, sampleRate, ANALYSIS_SR)
  const sr = ANALYSIS_SR
  const tauMin = Math.floor(sr / MAX_F)
  const tauMax = Math.ceil(sr / MIN_F)
  const W = Math.round(sr * 0.03) // integration window
  const hop = Math.round(sr * 0.01) // 10 ms frames
  const d = new Float64Array(tauMax + 1)

  const frames: RawFrame[] = []
  for (let start = 0; start + W + tauMax < x.length; start += hop) {
    const r = rms(x, start, W + tauMax)
    frames.push({ time: (start + (W + tauMax) / 2) / sr, midi: yin(x, start, W, tauMin, tauMax, d, sr, thresholds), rms: r })
  }
  return frames
}

/** Silence gate (relative to the loudest part of the take) + median smoothing. */
export function finishPitch(raw: RawFrame[], which: number, p: HumParams): PitchFrame[] {
  let peakRms = 0
  for (const f of raw) peakRms = Math.max(peakRms, f.rms)
  const gate = Math.max(p.gateFloor, peakRms * p.gateRatio)
  const frames = raw.map((f) => ({ time: f.time, rms: f.rms, midi: f.rms < gate ? null : f.midi[which] }))
  return medianSmooth(frames, p.medianHalf)
}

function yin(
  x: Float32Array,
  start: number,
  W: number,
  tauMin: number,
  tauMax: number,
  d: Float64Array,
  sr: number,
  thresholds: number[],
): Array<number | null> {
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
  return thresholds.map((threshold) => {
    let tau = -1
    for (let t = tauMin; t <= tauMax; t++) {
      if (d[t] < threshold) {
        while (t + 1 <= tauMax && d[t + 1] < d[t]) t++
        tau = t
        break
      }
    }
    return tau < 0 ? null : refine(d, tau, tauMax, sr)
  })
}

function refine(d: Float64Array, tau: number, tauMax: number, sr: number): number {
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

/** Median on voiced pitch to kill octave blips and jitter. */
function medianSmooth(frames: PitchFrame[], half: number): PitchFrame[] {
  const out = frames.map((f) => ({ ...f }))
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].midi === null) continue
    const win: number[] = []
    for (let j = i - half; j <= i + half; j++) {
      const m = frames[j]?.midi
      if (m != null) win.push(m)
    }
    win.sort((a, b) => a - b)
    out[i].midi = win[win.length >> 1]
  }
  return out
}

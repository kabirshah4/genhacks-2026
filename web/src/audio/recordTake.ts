// One recording pass: a bar of count-in clicks, then BARS bars captured sample-accurately,
// optionally over a backing part (e.g. the disc's drums) so you perform in time.

import { Band, type Mute, type Parts } from './band.ts'
import type { AudioSession } from './session.ts'
import type { StyleId } from '@/engine/styles.ts'
import { BEATS_PER_BAR, barSeconds } from '@/engine/types.ts'

export const GRID_MARGIN = 0.15 // seconds of audio kept before bar 1 for analysis
export const BARS = 4

export type RecordPhase = { kind: 'countin'; beat: number } | { kind: 'recording'; bar: number } | { kind: 'analyzing' }

export async function recordTake(o: {
  session: AudioSession
  bpm: number
  style: StyleId
  backing?: { parts: Parts; mute: Mute } | null
  nudgeMs?: number
  onPhase: (p: RecordPhase) => void
  onLevel?: (rms: number) => void
}): Promise<Float32Array> {
  const s = o.session
  await s.enableMic()
  const grid = { bpm: o.bpm, bars: BARS }
  const beat = 60 / o.bpm
  const bar = barSeconds(grid)
  const b = await Band.create(o.style)
  const t0 = s.now + 0.3
  const recStart = t0 + bar
  const recEnd = recStart + BARS * bar
  b.clicks(t0, BEATS_PER_BAR * (BARS + 1), beat)
  if (o.backing) b.play(o.backing.parts, grid, recStart, o.backing.mute)

  const timer = setInterval(() => {
    const now = s.now
    if (now < recStart) o.onPhase({ kind: 'countin', beat: Math.min(4, Math.max(1, 4 - Math.floor((now - t0) / beat))) })
    else o.onPhase({ kind: 'recording', bar: Math.min(BARS, Math.floor((now - recStart) / bar) + 1) })
  }, 40)
  try {
    const lat = s.latencyEstimate + (o.nudgeMs ?? 0) / 1000
    return await s.capture(recStart + lat - GRID_MARGIN, recEnd + lat + GRID_MARGIN, o.onLevel)
  } finally {
    clearInterval(timer)
    b.dispose()
    o.onPhase({ kind: 'analyzing' })
  }
}

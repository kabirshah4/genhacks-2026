// Recording, shared by every tab: count-in + capture with a status line, and file/sample input.

import { useState, useSyncExternalStore } from 'react'
import type { Parts } from '@/audio/band.ts'
import { getSession } from '@/audio/shared.ts'
import { GRID_MARGIN, recordTake, type RecordPhase } from '@/audio/recordTake.ts'
import type { StyleId } from '@/engine/styles.ts'
import { BARS } from '@/store/music.ts'

export type RecKind = 'hum' | 'beatbox' | 'bass'

// Live mic level while recording. Kept outside React state so only the meter re-renders.
let level = 0
let peak = 0
const subs = new Set<() => void>()
const setLevel = (v: number) => {
  level = v
  peak = Math.max(peak, v)
  subs.forEach((f) => f())
}
export const useMicLevel = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => level,
  )
/** Below this the mic barely heard anything (RMS of a 128-sample block). */
const QUIET = 0.006

/** Count-in + capture + analysis, with a status line the screen can show. */
export function useRecorder() {
  const [phase, setPhase] = useState<RecordPhase | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = phase !== null
  async function record(o: { bpm: number; style: StyleId; backing?: { parts: Parts; kind: RecKind } | null }) {
    setError(null)
    const s = await getSession()
    const mute = o.backing?.kind === 'beatbox' ? { drums: true } : o.backing?.kind === 'bass' ? { bass: true } : { melody: true, chords: true, bass: true }
    try {
      peak = 0
      const samples = await recordTake({ session: s, bpm: o.bpm, style: o.style, backing: o.backing ? { parts: o.backing.parts, mute } : null, onPhase: setPhase, onLevel: setLevel })
      setLevel(0)
      if (peak < QUIET) setError('the mic barely heard you: check the input device in your system sound settings, or hum closer')
      return { samples, sr: s.sampleRate }
    } catch (e) {
      setLevel(0)
      setPhase(null)
      setError(e instanceof Error && /denied|allowed|permission/i.test(e.message) ? 'microphone blocked: allow it in the address bar' : String(e instanceof Error ? e.message : e))
      return null
    }
  }
  const status =
    phase?.kind === 'countin' ? `count in · ${phase.beat}` : phase?.kind === 'recording' ? `● rec · bar ${phase.bar}/${BARS}` : phase?.kind === 'analyzing' ? 'listening…' : null
  return { phase, busy, error, record, done: () => setPhase(null), status }
}

/** Decode an audio file (or the bundled sample hum) and pad it so a note at 0:00 still counts. */
export async function fileSamples(file: Blob) {
  const s = await getSession()
  const decoded = await s.decodeFile(file as File)
  const pad = Math.round(GRID_MARGIN * s.sampleRate)
  const samples = new Float32Array(decoded.length + pad)
  samples.set(decoded, pad)
  return { samples, sr: s.sampleRate }
}
export const sampleHum = async () => fileSamples(await (await fetch(`${import.meta.env.BASE_URL}demo/sample-hum.mp3`)).blob())


// Recording, shared by every tab: count-in + capture with a status line, and file/sample input.

import { useState } from 'react'
import type { Parts } from '@/audio/band.ts'
import { getSession } from '@/audio/shared.ts'
import { GRID_MARGIN, recordTake, type RecordPhase } from '@/audio/recordTake.ts'
import type { StyleId } from '@/engine/styles.ts'
import { BARS } from '@/store/music.ts'

export type RecKind = 'hum' | 'beatbox' | 'bass'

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
      const samples = await recordTake({ session: s, bpm: o.bpm, style: o.style, backing: o.backing ? { parts: o.backing.parts, mute } : null, onPhase: setPhase })
      return { samples, sr: s.sampleRate }
    } catch (e) {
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


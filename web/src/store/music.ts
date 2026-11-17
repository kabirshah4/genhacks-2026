// Turning saved discs into music, and recordings into compact files.

import { arrange } from '@/engine/analyze.ts'
import { makeBeat, STYLES, type StyleId } from '@/engine/styles.ts'
import type { Grid, Note } from '@/engine/types.ts'
import type { Parts } from '@/audio/band.ts'
import type { DeckDisc } from '@/ui/Machine3D.tsx'
import type { Disc } from './library.ts'

export const BARS = 4

/** Everything needed to play a disc: parts, key and chord names. */
export function discMusic(d: Disc) {
  const grid: Grid = { bpm: d.bpm, bars: BARS }
  const song = arrange(d.melody, d.bass ?? [], grid)
  const beat = makeBeat(d.style, song.key, song.chords, song.melody, BARS, d.seed)
  const parts: Parts = {
    drums: d.drums?.length ? d.drums : beat.drums,
    bass: d.bass?.length ? song.bass : beat.bass,
    melody: song.melody,
    chords: beat.chords,
  }
  return { parts, key: song.key, chords: song.chords.map((c) => c.name).join(' – '), song }
}

const labelCache = new WeakMap<Disc, DeckDisc>()
/** The printed label (and identity) the desk uses for a disc. Cached per disc object. */
export function deckDisc(d: Disc): DeckDisc {
  let v = labelCache.get(d)
  if (!v) {
    const m = discMusic(d)
    v = { uid: d.id, id: d.style, name: d.title, burned: true, keyName: m.key.name, chords: m.chords, bpm: d.bpm, art: d.art }
    labelCache.set(d, v)
  }
  return v
}

export const styleName = (id: StyleId) => STYLES.find((s) => s.id === id)!.name

/** How long one pass of a disc lasts, e.g. "0:11". */
export function discLength(bpm: number): string {
  const secs = Math.round((BARS * 4 * 60) / bpm)
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
}

/** "Nov 17, 2026" (and the time, when `withTime`). */
export function madeOn(at: number, withTime = false): string {
  const d = new Date(at)
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return withTime ? `${date}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : date
}

// ---------------------------------------------------------------- starter discs

const n = (step: number, length: number, midi: number): Note => ({ step, length, midi, rawMidi: midi })
const SAMPLE_TUNE: Note[] = [
  n(0, 4, 60), n(4, 4, 64), n(8, 4, 67), n(12, 4, 64), n(16, 8, 65), n(24, 8, 62),
  n(32, 4, 60), n(36, 2, 62), n(38, 2, 64), n(40, 8, 62), n(48, 8, 67), n(56, 8, 60),
]
const shift = (s: number) => SAMPLE_TUNE.map((x) => ({ ...x, midi: x.midi + s, rawMidi: x.rawMidi + s }))

export function starterDiscs(): Disc[] {
  const now = Date.now()
  const mk = (i: number, title: string, style: StyleId, bpm: number, semis: number, playlists: string[]): Disc => ({
    id: `sample_${i}`,
    title,
    style,
    bpm,
    seed: i,
    melody: shift(semis),
    playlists,
    createdAt: now - i * 60_000,
    sample: true,
  })
  return [
    mk(1, 'night bus', 'lofi', 85, 0, ['late']),
    mk(2, 'kitchen hum', 'boombap', 92, -3, ['late', 'gym']),
    mk(3, 'shower idea', 'trap', 70, -4, ['gym']),
    mk(4, 'bike home', 'lofi', 78, -5, ['late', 'for maya']),
    mk(5, 'library', 'boombap', 88, 5, []),
    mk(6, 'warm up', 'trap', 72, 4, ['gym', 'for maya']),
  ]
}

// ---------------------------------------------------------------- recordings

/** 16-bit mono WAV at 22.05 kHz: about 44 KB per second, plenty for a hum. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const rate = 22050
  const ratio = sampleRate / rate
  const n = Math.floor(samples.length / ratio)
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 2, true)
  str(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[Math.floor(i * ratio)]))
    v.setInt16(44 + i * 2, s * 32767, true)
  }
  return new Blob([buf], { type: 'audio/wav' })
}

/** ~120 loudness values for drawing the take's waveform. */
export function peaksOf(samples: Float32Array, count = 120): number[] {
  const size = Math.floor(samples.length / count)
  const out: number[] = []
  let max = 0
  for (let i = 0; i < count; i++) {
    let p = 0
    for (let j = i * size; j < (i + 1) * size; j++) p = Math.max(p, Math.abs(samples[j]))
    out.push(p)
    max = Math.max(max, p)
  }
  return out.map((p) => Math.round((p / (max || 1)) * 100) / 100)
}

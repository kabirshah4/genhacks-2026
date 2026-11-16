// Minimal Standard MIDI File (type 1) writer: tune, bass, chords and drums on separate
// tracks, drums on channel 10 with General MIDI notes. Opens in any DAW.

import type { Parts } from '@/audio/band.ts'
import type { DrumType } from '@/engine/types.ts'

const PPQ = 480
const TICKS_PER_STEP = PPQ / 4
const GM_DRUM: Record<DrumType, number> = { kick: 36, snare: 38, hat: 42 }

type Ev = { tick: number; data: number[] }

const vlq = (n: number) => {
  const out = [n & 0x7f]
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80)
  return out
}
const str = (s: string) => [...s].map((c) => c.charCodeAt(0))
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]

function track(name: string, events: Ev[], extra: Ev[] = []) {
  const all = [{ tick: 0, data: [0xff, 0x03, name.length, ...str(name)] }, ...extra, ...events].sort((a, b) => a.tick - b.tick || (a.data[0] & 0xf0) - (b.data[0] & 0xf0))
  const bytes: number[] = []
  let last = 0
  for (const e of all) {
    bytes.push(...vlq(e.tick - last), ...e.data)
    last = e.tick
  }
  bytes.push(0, 0xff, 0x2f, 0)
  return [...str('MTrk'), ...u32(bytes.length), ...bytes]
}

const note = (ch: number, step: number, len: number, midi: number, vel = 96): Ev[] => {
  const on = Math.round(step * TICKS_PER_STEP)
  const off = Math.round((step + len) * TICKS_PER_STEP) - 1
  return [
    { tick: on, data: [0x90 | ch, midi, vel] },
    { tick: Math.max(on + 1, off), data: [0x80 | ch, midi, 0] },
  ]
}

export function partsToMidi(parts: Parts, bpm: number): Blob {
  const tempo = Math.round(60_000_000 / bpm)
  const meta: Ev[] = [
    { tick: 0, data: [0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] },
    { tick: 0, data: [0xff, 0x58, 4, 4, 2, 24, 8] },
  ]
  const tracks = [
    track('tune', parts.melody.flatMap((n) => note(0, n.step, n.length, n.midi)), meta),
    track('bass', parts.bass.flatMap((n) => note(1, n.step, n.length, n.midi))),
    track('chords', parts.chords.flatMap((c) => c.midis.flatMap((m) => note(2, c.step, c.length, m, 70)))),
    track('drums', parts.drums.flatMap((h) => note(9, h.step, 0.5, GM_DRUM[h.type], Math.round((h.velocity ?? 0.8) * 127)))),
  ]
  const head = [...str('MThd'), ...u32(6), 0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255]
  return new Blob([new Uint8Array([...head, ...tracks.flat()])], { type: 'audio/midi' })
}

export function download(blob: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

// Fit the hum → notes engine's knobs to real humming and singing.
// Run: node scripts/train-engine.ts
//
// Data 1: HumTrans (Liu et al. 2023, CC BY-NC 4.0), real humming with the intended notes.
// Fetch a sample with scripts/fetch-humtrans.py. Its labels are not time-aligned (people start
// late, drift, and hum in their own key), so it is scored on the right notes in the right order:
// longest common subsequence after the best transposition, as an F1. Official train/test split.
//
// Data 2: vocadito (Bittner et al. 2021, CC BY 4.0, zenodo.org/records/5557945), 40 solo vocal
// excerpts, each with notes marked by two trained musicians. Audio is not in the repo.
//
// Metric: note F1. A detected note counts if its onset is within 100 ms and its pitch within
// half a semitone of a marked note (each marked note matches once). Scored against both
// annotators and averaged, because they often disagree.
//
// Split by singer, so the test set is voices the search never saw.
// Search: random search, then coordinate refinement, on the train singers only.
// Output: src/engine/tuned.json (the engine loads it via params.ts).

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rawPitch, finishPitch, type RawFrame } from '../src/engine/pitch.ts'
import { segmentNotes } from '../src/engine/melody.ts'
import { DEFAULTS, type HumParams } from '../src/engine/params.ts'
import { freqToMidi, median } from '../src/engine/dsp.ts'

const DIR = join(import.meta.dirname, '../../data/vocadito')
const HUM = join(import.meta.dirname, '../../data/humtrans')
const HUM_WEIGHT = 0.6 // humming is what the app gets; singing keeps it honest
const THRESHOLDS = [0.08, 0.1, 0.12, 0.15, 0.18, 0.22, 0.26, 0.3, 0.35, 0.4]
const ONSET_TOL = 0.1
const PITCH_TOL = 0.5

type Ref = { on: number; midi: number }
type Track = { id: string; kind: 'hum' | 'sing'; singer: string; raw: RawFrame[]; refs: Ref[][] }

function readWav(path: string): { x: Float32Array; sr: number } {
  const b = readFileSync(path)
  let off = 12
  let sr = 44100
  let ch = 1
  let bits = 16
  while (off < b.length) {
    const id = b.toString('ascii', off, off + 4)
    const size = b.readUInt32LE(off + 4)
    if (id === 'fmt ') {
      ch = b.readUInt16LE(off + 10)
      sr = b.readUInt32LE(off + 12)
      bits = b.readUInt16LE(off + 22)
    } else if (id === 'data') {
      if (bits !== 16) throw new Error(`${path}: expected 16-bit PCM, got ${bits}`)
      const n = Math.floor(size / 2 / ch)
      const x = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        let s = 0
        for (let c = 0; c < ch; c++) s += b.readInt16LE(off + 8 + (i * ch + c) * 2)
        x[i] = s / ch / 32768
      }
      return { x, sr }
    }
    off += 8 + size + (size % 2)
  }
  throw new Error(`${path}: no data chunk`)
}

/** vocadito CSVs give Hz; our HumTrans CSVs give MIDI note numbers. */
const readNotes = (path: string, isMidi = false): Ref[] =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((l) => l.split(',').map(Number))
    .filter((r) => r[1] > 0)
    .map(([on, v]) => ({ on, midi: isMidi ? v : freqToMidi(v) }))

function f1(est: Ref[], ref: Ref[]): number {
  if (!est.length || !ref.length) return est.length === ref.length ? 1 : 0
  const used = new Set<number>()
  let hit = 0
  for (const e of est) {
    let best = -1
    let bestD = Infinity
    ref.forEach((r, i) => {
      const d = Math.abs(r.on - e.on)
      if (!used.has(i) && d <= ONSET_TOL && Math.abs(r.midi - e.midi) <= PITCH_TOL && d < bestD) {
        best = i
        bestD = d
      }
    })
    if (best >= 0) {
      used.add(best)
      hit++
    }
  }
  const p = hit / est.length
  const r = hit / ref.length
  return p + r ? (2 * p * r) / (p + r) : 0
}

/** Right notes in the right order: LCS F1 after the best transposition (timing ignored). */
function seqF1(est: number[], ref: number[]): number {
  if (!est.length || !ref.length) return 0
  const k0 = median(ref) - median(est)
  let best = 0
  for (const k of [k0, k0 - 1, k0 + 1, k0 - 12, k0 + 12]) {
    const prev = new Int16Array(ref.length + 1)
    const cur = new Int16Array(ref.length + 1)
    for (let i = 0; i < est.length; i++) {
      const e = est[i] + k
      for (let j = 0; j < ref.length; j++) cur[j + 1] = Math.abs(e - ref[j]) <= 0.5 ? prev[j] + 1 : Math.max(prev[j + 1], cur[j])
      prev.set(cur)
    }
    best = Math.max(best, prev[ref.length])
  }
  const p = best / est.length
  const r = best / ref.length
  return p + r ? (2 * p * r) / (p + r) : 0
}

function notesOf(t: Track, p: HumParams) {
  const which = THRESHOLDS.indexOf(p.yinThreshold)
  return segmentNotes(finishPitch(t.raw, which, p), p).map((s) => ({ on: s.start, midi: median(s.pitches) }))
}
function evalTrack(t: Track, p: HumParams): number {
  const est = notesOf(t, p)
  if (t.kind === 'hum') return seqF1(est.map((n) => n.midi), t.refs[0].map((n) => n.midi))
  return t.refs.reduce((a, r) => a + f1(est, r), 0) / t.refs.length
}
const mean = (ts: Track[], p: HumParams) => (ts.length ? ts.reduce((a, t) => a + evalTrack(t, p), 0) / ts.length : 0)
const score = (ts: Track[], p: HumParams) => {
  const hum = ts.filter((t) => t.kind === 'hum')
  const sing = ts.filter((t) => t.kind === 'sing')
  if (!hum.length) return mean(sing, p)
  return HUM_WEIGHT * mean(hum, p) + (1 - HUM_WEIGHT) * mean(sing, p)
}
const report = (label: string, p: HumParams) =>
  console.log(`${label.padEnd(12)} humming F1 ${mean(test.filter((t) => t.kind === 'hum'), p).toFixed(3)} · singing F1 ${mean(test.filter((t) => t.kind === 'sing'), p).toFixed(3)}  (held-out people)`)

// ---------------------------------------------------------------- load
const meta = readFileSync(join(DIR, 'vocadito_metadata.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(','))
const singerOf = new Map(meta.map((r) => [Number(r[0]), r[1]]))
const noteFiles = readdirSync(join(DIR, 'Annotations/Notes'))
const t0 = Date.now()
const tracks: Track[] = [...singerOf.keys()].map((id) => {
  const { x, sr } = readWav(join(DIR, `Audio/vocadito_${id}.wav`))
  const refs = noteFiles.filter((f) => f.startsWith(`vocadito_${id}_notes`)).map((f) => readNotes(join(DIR, 'Annotations/Notes', f)))
  return { id: `v${id}`, kind: 'sing' as const, singer: singerOf.get(id)!, raw: rawPitch(x, sr, THRESHOLDS), refs }
})
// vocadito: hold out every 4th singer
const singers = [...new Set(tracks.map((t) => t.singer))].sort()
const testSingers = new Set(singers.filter((_, i) => i % 4 === 3))
const train = tracks.filter((t) => !testSingers.has(t.singer))
const test = tracks.filter((t) => testSingers.has(t.singer))

// HumTrans: the official split (its test hummers are separate people)
for (const split of ['train', 'test'] as const) {
  const d = join(HUM, split)
  if (!existsSync(d)) continue
  for (const f of readdirSync(d).filter((f) => f.endsWith('.wav'))) {
    const { x, sr } = readWav(join(d, f))
    const ref = readNotes(join(d, f.replace('.wav', '.csv')), true)
    const t: Track = { id: f, kind: 'hum', singer: f.split('_')[0], raw: rawPitch(x, sr, THRESHOLDS), refs: [ref] }
    ;(split === 'train' ? train : test).push(t)
  }
}
const count = (ts: Track[], k: string) => ts.filter((t) => t.kind === k).length
console.log(`pitch-tracked in ${((Date.now() - t0) / 1000).toFixed(1)}s · humming train ${count(train, 'hum')} / test ${count(test, 'hum')} · singing train ${count(train, 'sing')} / test ${count(test, 'sing')}`)

// ---------------------------------------------------------------- search
const SPACE: { [K in keyof HumParams]: number[] } = {
  // ≥ 0.15: both datasets are fairly clean recordings; stricter values look better on them but
  // drop breathy laptop-mic hums (scripts/test-real-hum.ts), which is what the app actually gets.
  yinThreshold: THRESHOLDS.filter((t) => t >= 0.15),
  gateRatio: [0.02, 0.04, 0.06, 0.08, 0.1, 0.13, 0.16, 0.2],
  gateFloor: [0.001, 0.002, 0.004, 0.006],
  medianHalf: [1, 2, 3, 4, 5],
  minNoteSec: [0.04, 0.06, 0.07, 0.09, 0.11, 0.14, 0.18],
  jumpSemitones: [0.5, 0.6, 0.7, 0.8, 1, 1.2, 1.5],
  jumpFrames: [2, 3, 4, 5, 6, 8, 10],
  rearticulate: [0, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6],
  octaveFix: [0, 1],
}
const keys = Object.keys(SPACE) as (keyof HumParams)[]
let seed = 42
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]

let best = { ...DEFAULTS }
let bestS = score(train, best)
const base = { train: bestS, test: score(test, DEFAULTS) }
report('hand-picked', DEFAULTS)

for (let i = 0; i < 300; i++) {
  const p = Object.fromEntries(keys.map((k) => [k, pick(SPACE[k])])) as HumParams
  const s = score(train, p)
  if (s > bestS) [best, bestS] = [p, s]
}
console.log(`random search: train F1 ${bestS.toFixed(3)}`)

for (let pass = 0; pass < 4; pass++) {
  let moved = false
  for (const k of keys)
    for (const v of SPACE[k]) {
      const p = { ...best, [k]: v }
      const s = score(train, p)
      if (s > bestS + 1e-6) {
        ;[best, bestS] = [p, s]
        moved = true
      }
    }
  if (!moved) break
}
const testS = score(test, best)
report('trained', best)
console.log('params:', JSON.stringify(best))

if (testS > base.test) {
  writeFileSync(join(import.meta.dirname, '../src/engine/tuned.json'), JSON.stringify({ ...best, _trainedOn: 'HumTrans sample (CC BY-NC 4.0) + vocadito (CC BY 4.0)', _testScore: +testS.toFixed(3), _handPickedTestScore: +base.test.toFixed(3) }, null, 2) + '\n')
  console.log('wrote src/engine/tuned.json')
} else console.log('no gain on held-out singers; tuned.json left alone')

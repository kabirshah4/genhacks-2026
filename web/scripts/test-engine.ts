// Engine smoke test with synthetic audio. Run: node scripts/test-engine.ts
// Synthesizes imperfect "hums" (vibrato, off-pitch, gaps, noise) and a beatbox-ish
// drum take, then checks the engine recovers them.

import { analyzePitched, analyzeDrums, arrange } from '../src/engine/analyze.ts'
import { midiToFreq } from '../src/engine/dsp.ts'
import { detectOnsets } from '../src/engine/drums.ts'
import { stepSeconds, type Grid, type DrumType } from '../src/engine/types.ts'

const SR = 48000
const grid: Grid = { bpm: 90, bars: 4 }
const LEAD = 0.5 // seconds of silence before step 0
const sd = stepSeconds(grid)
const totalSec = LEAD + grid.bars * 16 * sd + 0.5

let failures = 0
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  — ' + detail : ''}`)
  if (!ok) failures++
}

// deterministic noise
let seed = 1
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1

function hum(notes: Array<[number, number, number]>, detuneCents: number, timingJitter = 0.03): Float32Array {
  const x = new Float32Array(Math.ceil(totalSec * SR))
  for (const [step, len, midi] of notes) {
    const jitter = rand() * timingJitter
    const t0 = LEAD + step * sd + jitter
    const t1 = LEAD + (step + len) * sd - 0.04 // small breath gap
    let phase = 0
    for (let i = Math.floor(t0 * SR); i < t1 * SR; i++) {
      const t = i / SR - t0
      const vib = 0.25 * Math.sin(2 * Math.PI * 5.5 * t) // ±25 cents vibrato
      const f = midiToFreq(midi + detuneCents / 100 + vib)
      phase += (2 * Math.PI * f) / SR
      const env = Math.min(1, t / 0.03) * Math.min(1, (t1 - i / SR) / 0.03)
      let s = 0
      for (let h = 1; h <= 5; h++) s += Math.sin(phase * h) / (h * h)
      x[i] += 0.3 * env * s
    }
  }
  for (let i = 0; i < x.length; i++) x[i] += 0.003 * rand()
  return x
}

function beatbox(hits: Array<[number, DrumType]>): Float32Array {
  const x = new Float32Array(Math.ceil(totalSec * SR))
  for (const [step, type] of hits) {
    const t0 = LEAD + step * sd + rand() * 0.02
    const n0 = Math.floor(t0 * SR)
    let phase = 0
    let prev = 0
    let prev2 = 0
    for (let i = 0; i < SR * 0.2 && n0 + i < x.length; i++) {
      const t = i / SR
      let s = 0
      if (type === 'kick') {
        const f = 50 + 100 * Math.exp(-t / 0.03)
        phase += (2 * Math.PI * f) / SR
        s = Math.sin(phase) * Math.exp(-t / 0.08)
      } else if (type === 'snare') {
        // band-limited noise (~0.5–3 kHz) + a little body, like a beatboxed "k"/"pf"
        phase += (2 * Math.PI * 200) / SR
        const n = rand()
        prev += (1 - Math.exp((-2 * Math.PI * 3000) / SR)) * (n - prev)
        prev2 += (1 - Math.exp((-2 * Math.PI * 500) / SR)) * (n - prev2)
        s = (2.5 * (prev - prev2) + 0.2 * Math.sin(phase)) * Math.exp(-t / 0.06)
      } else {
        const n = rand()
        const hp = n - 2 * prev + prev2 // second difference = strong high-pass
        prev2 = prev
        prev = n
        s = 0.4 * hp * Math.exp(-t / 0.025)
      }
      x[n0 + i] += 0.5 * s
    }
  }
  for (let i = 0; i < x.length; i++) x[i] += 0.002 * rand()
  return x
}

// ---- Melody: a simple tune in C major, sung ~30 cents sharp with vibrato
const tune: Array<[number, number, number]> = [
  [0, 4, 60], [4, 4, 64], [8, 4, 67], [12, 4, 64],
  [16, 8, 65], [24, 8, 62],
  [32, 4, 60], [36, 2, 62], [38, 2, 64], [40, 4, 62], [44, 4, 62], // repeated D
  [48, 8, 67], [56, 8, 60],
]
const melodyRaw = analyzePitched(hum(tune, 30), SR, grid, LEAD)

// ---- Bass: hummed in a normal voice register; engine should drop it an octave+
const bassLine: Array<[number, number, number]> = [
  [0, 16, 48], [16, 16, 53], [32, 16, 55], [48, 16, 48],
]
const bassRaw = analyzePitched(hum(bassLine, -20), SR, grid, LEAD)

const song = arrange(melodyRaw, bassRaw, grid)

const fmt = (ns: { step: number; length: number; midi: number }[]) => ns.map((n) => `${n.step}:${n.length}:${n.midi}`).join(' ')
console.log('melody expected', fmt(tune.map(([step, length, midi]) => ({ step, length, midi }))))
console.log('melody got     ', fmt(song.melody))

const matched = tune.filter(([step, , midi]) => song.melody.some((n) => Math.abs(n.step - step) <= 1 && n.midi === midi))
check('melody notes recovered (pitch + start within 1 step)', matched.length >= tune.length - 1, `${matched.length}/${tune.length}`)
check('no extra melody notes', song.melody.length <= tune.length + 1, `${song.melody.length} notes`)
check('key detected as C major', song.key.name === 'C major', song.key.name)

console.log('bass got       ', fmt(song.bass))
check('bass 4 notes', song.bass.length === 4, `${song.bass.length}`)
check('bass in bass register', song.bass.every((n) => n.midi <= 52 && n.midi >= 28))
check(
  'bass pitch classes C F G C',
  song.bass.map((n) => n.midi % 12).join(',') === '0,5,7,0',
  song.bass.map((n) => n.midi % 12).join(','),
)
console.log('chords         ', song.chords.map((c) => c.name).join(' '))
check('starts and ends on C', song.chords[0].name === 'C' && song.chords[3].name === 'C')

// ---- Drums: classic boom-bap
const pattern: Array<[number, DrumType]> = []
for (let bar = 0; bar < 4; bar++) {
  const b = bar * 16
  pattern.push([b, 'kick'], [b + 4, 'snare'], [b + 8, 'kick'], [b + 12, 'snare'])
  pattern.push([b + 2, 'hat'], [b + 6, 'hat'], [b + 10, 'hat'], [b + 14, 'hat'])
}
const take = beatbox(pattern)
const hits = analyzeDrums(take, SR, grid, LEAD)
for (const o of detectOnsets(take, SR).slice(0, 8)) console.log(`  onset ${o.time.toFixed(3)}s  ${o.type.padEnd(5)} brightnessHz ${o.brightnessHz.toFixed(0)}Hz  low ${o.lowRatio.toFixed(2)}`)
const correct = pattern.filter(([step, type]) => hits.some((h) => h.step === step && h.type === type))
const byType = (t: DrumType) => `${pattern.filter(([s, ty]) => ty === t && hits.some((h) => h.step === s && h.type === t)).length}/${pattern.filter(([, ty]) => ty === t).length}`
check('drum hits on right step + type', correct.length >= pattern.length * 0.9, `${correct.length}/${pattern.length} (kick ${byType('kick')}, snare ${byType('snare')}, hat ${byType('hat')})`)
check('no extra drum hits', hits.length <= pattern.length + 2, `${hits.length} hits`)

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)

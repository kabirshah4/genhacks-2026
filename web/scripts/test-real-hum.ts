// Real-world hum stress test. Run: node scripts/test-real-hum.ts
//
// test-engine.ts proves the engine on clean synthetic hums. This one adds the things a real
// laptop recording has, one at a time, and scores how many hummed notes come back:
//   quiet level (no auto-gain), room noise, breathy voice, scoops into notes, legato
//   (no gaps), and the click track / backing beat leaking from the speakers into the mic.

import { analyzePitched } from '../src/engine/analyze.ts'
import { midiToFreq } from '../src/engine/dsp.ts'
import { stepSeconds, type Grid } from '../src/engine/types.ts'

const SR = 48000
const grid: Grid = { bpm: 85, bars: 4 }
const MARGIN = 0.15 // same as GRID_MARGIN in recordTake.ts
const sd = stepSeconds(grid)
const beat = 60 / grid.bpm
const totalSec = MARGIN + grid.bars * 16 * sd + MARGIN

let seed = 7
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1

// "Twinkle"-ish tune a person might hum: [step, length, midi]
const TUNE: Array<[number, number, number]> = [
  [0, 4, 60], [4, 4, 60], [8, 4, 67], [12, 4, 67],
  [16, 4, 69], [20, 4, 69], [24, 8, 67],
  [32, 4, 65], [36, 4, 65], [40, 4, 64], [44, 4, 64],
  [48, 4, 62], [52, 4, 62], [56, 8, 60],
]

type Cond = { level: number; noise: number; breath: number; scoop: boolean; legato: boolean; drift: number; clicks: number; drums: number; low?: boolean }
const BASE: Cond = { level: 0.3, noise: 0.002, breath: 0, scoop: false, legato: false, drift: 0, clicks: 0, drums: 0 }

function render(c: Cond): Float32Array {
  const x = new Float32Array(Math.ceil(totalSec * SR))
  const shift = c.low ? -12 : 0
  let phase = 0
  let lp = 0
  TUNE.forEach(([step, len, midi0], k) => {
    const midi = midi0 + shift
    const t0 = MARGIN + step * sd + rand() * 0.04
    const t1 = MARGIN + (step + len) * sd - (c.legato ? -0.01 : 0.06)
    const off = c.drift * rand() // sing a bit sharp/flat, per note
    const prev = k ? TUNE[k - 1][2] + shift : midi
    for (let i = Math.floor(t0 * SR); i < t1 * SR && i < x.length; i++) {
      const t = i / SR - t0
      // scoop: start from the previous note (legato glide) or a semitone under, slide up over 90 ms
      const from = c.legato ? prev : midi - 1
      const glide = c.scoop || c.legato ? (from - midi) * Math.max(0, 1 - t / 0.09) : 0
      const vib = 0.3 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, t / 0.3)
      const f = midiToFreq(midi + off / 100 + vib + glide + 0.04 * rand())
      phase += (2 * Math.PI * f) / SR
      const env = Math.min(1, t / 0.04) * Math.min(1, (t1 - i / SR) / 0.04) * (0.8 + 0.2 * Math.sin(2 * Math.PI * 1.3 * t))
      // closed-mouth hum: strong fundamental, a few weak harmonics, plus breath noise
      let s = Math.sin(phase) + 0.35 * Math.sin(2 * phase) + 0.12 * Math.sin(3 * phase) + 0.05 * Math.sin(4 * phase)
      lp += 0.2 * (rand() - lp)
      s = s * (1 - c.breath) + c.breath * 3 * lp
      x[i] += c.level * env * s
    }
  })
  // speaker bleed: metronome clicks (880 Hz, 1760 on the downbeat) through all 5 bars
  if (c.clicks) {
    const firstClick = MARGIN - 4 * beat
    for (let b = 0; b < 20; b++) {
      const t0 = firstClick + b * beat
      const f = b % 4 === 0 ? 1760 : 880
      for (let i = 0; i < 0.12 * SR; i++) {
        const n = Math.floor(t0 * SR) + i
        if (n < 0 || n >= x.length) continue
        const t = i / SR
        x[n] += c.clicks * Math.exp(-t / 0.025) * Math.sin(2 * Math.PI * f * t)
      }
    }
  }
  // speaker bleed: backing kick + snare + hats (laptop speakers have no sub-bass)
  if (c.drums) {
    for (let step = 0; step < 64; step++) {
      const t0 = MARGIN + step * sd
      const kick = step % 8 === 0 || step % 16 === 10
      const snare = step % 8 === 4
      for (let i = 0; i < 0.15 * SR; i++) {
        const n = Math.floor(t0 * SR) + i
        if (n >= x.length) break
        const t = i / SR
        let s = 0.15 * rand() * Math.exp(-t / 0.01) // hat
        if (kick) s += Math.sin(2 * Math.PI * (90 + 140 * Math.exp(-t / 0.02)) * t) * Math.exp(-t / 0.08)
        if (snare) s += (0.7 * rand() + 0.4 * Math.sin(2 * Math.PI * 190 * t)) * Math.exp(-t / 0.06)
        x[n] += c.drums * s
      }
    }
  }
  for (let i = 0; i < x.length; i++) x[i] += c.noise * rand()
  return x
}

/** Did each hummed note come back at the right pitch (±1 semitone, any octave) and time (±1 step)? */
function score(c: Cond) {
  const notes = analyzePitched(render(c), SR, grid, MARGIN)
  let hit = 0
  for (const [step, , midi] of TUNE) {
    const target = midi + (c.low ? -12 : 0)
    if (notes.some((n) => Math.abs(n.step - step) <= 1 && Math.abs(n.midi - target) <= 1)) hit++
  }
  return { hit, total: TUNE.length, found: notes.length }
}

const cases: Array<[string, Partial<Cond>]> = [
  ['clean (like test-engine)', {}],
  ['quiet laptop mic (no auto-gain)', { level: 0.02, noise: 0.001 }],
  ['quiet + room noise', { level: 0.02, noise: 0.004 }],
  ['breathy hum', { level: 0.05, breath: 0.35 }],
  ['scoops into notes, ±30c off', { scoop: true, drift: 30 }],
  ['legato (no gaps between notes)', { legato: true }],
  ['low hum (an octave down)', { low: true }],
  ['click bleed from speakers', { level: 0.05, clicks: 0.03 }],
  ['backing drums bleed', { level: 0.05, drums: 0.03 }],
  ['real laptop: all of the above', { level: 0.04, noise: 0.003, breath: 0.25, scoop: true, drift: 30, legato: true, clicks: 0.02, drums: 0.02 }],
]

let worst = 1
for (const [label, over] of cases) {
  const r = score({ ...BASE, ...over })
  worst = Math.min(worst, r.hit / r.total)
  const ok = r.hit / r.total >= 0.8 && r.found <= r.total * 1.5
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(34)} ${r.hit}/${r.total} notes · ${r.found} found`)
}
process.exitCode = worst >= 0.8 ? 0 : 1

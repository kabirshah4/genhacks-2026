// Beat generator sanity checks. Run: node scripts/test-styles.ts

import { arrange } from '../src/engine/analyze.ts'
import { STYLES, makeBeat } from '../src/engine/styles.ts'
import { totalSteps, type Grid, type Note } from '../src/engine/types.ts'

const grid: Grid = { bpm: 85, bars: 4 }
const n = (step: number, length: number, midi: number): Note => ({ step, length, midi, rawMidi: midi + 0.2 })
// A tune in A minor
const tune = [n(0, 4, 69), n(4, 4, 72), n(8, 8, 76), n(16, 4, 74), n(20, 4, 72), n(24, 8, 69), n(32, 6, 67), n(38, 2, 69), n(40, 8, 72), n(48, 8, 71), n(56, 8, 69)]
const song = arrange(tune, [], grid)
console.log(`key ${song.key.name} · chords ${song.chords.map((c) => c.name).join(' ')}`)

let failures = 0
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  — ' + detail : ''}`)
  if (!ok) failures++
}

check('key is A minor (or relative C major)', ['A minor', 'C major'].includes(song.key.name), song.key.name)
check('harmony moves (no chord repeated in consecutive bars)', song.chords.every((c, i) => i === 0 || c.name !== song.chords[i - 1].name), song.chords.map((c) => c.name).join(' '))

for (const s of STYLES) {
  const beat = makeBeat(s.id, song.key, song.chords, song.melody, grid.bars)
  const max = totalSteps(grid)
  const kicks = beat.drums.filter((d) => d.type === 'kick').length
  const snares = beat.drums.filter((d) => d.type === 'snare').length
  const hats = beat.drums.filter((d) => d.type === 'hat').length
  console.log(`\n${s.emoji} ${s.name}: ${kicks} kicks, ${snares} snares, ${hats} hats, ${beat.bass.length} bass notes, ${beat.chords.length} chord hits`)
  check(`${s.name}: every bar has kick + snare`, [0, 1, 2, 3].every((b) => ['kick', 'snare'].every((t) => beat.drums.some((d) => d.type === t && Math.floor(d.step / 16) === b))))
  check(`${s.name}: all events inside the loop`, [...beat.drums, ...beat.bass, ...beat.chords].every((e) => e.step >= 0 && e.step < max))
  check(`${s.name}: bass in bass register`, beat.bass.every((b) => b.midi >= 24 && b.midi <= 48), beat.bass.map((b) => b.midi).join(','))
  check(`${s.name}: bass notes don't overlap`, beat.bass.every((b, i) => i === 0 || beat.bass[i - 1].step + beat.bass[i - 1].length <= b.step))
  check(`${s.name}: chord voicings in keys register`, beat.chords.every((c) => c.midis.every((m) => m >= 48 && m <= 72)))
  check(`${s.name}: at least one chord per bar`, beat.chords.length >= grid.bars)
}

// Learned grooves: deterministic per seed, varied across seeds, carry real microtiming.
const sig = (seed: number) => JSON.stringify(makeBeat('boombap', song.key, song.chords, song.melody, grid.bars, seed).drums.map((d) => [d.type, d.step]))
check('same seed → same groove', sig(1) === sig(1))
const variety = new Set([0, 1, 2, 3, 4, 5, 6, 7].map(sig)).size
check('re-rolling gives different grooves', variety >= 4, `${variety}/8 distinct`)
const lofiDrums = makeBeat('lofi', song.key, song.chords, song.melody, grid.bars, 3).drums
check('lofi drums carry learned microtiming', lofiDrums.some((d) => d.offset !== undefined && d.offset !== 0))

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)

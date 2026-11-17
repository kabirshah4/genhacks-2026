// Beat generator sanity checks. Run: node scripts/test-styles.ts

import { arrange } from '../src/engine/analyze.ts'
import { STYLES, bpmFor, makeBeat, type StyleId } from '../src/engine/styles.ts'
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

// Every genre is listed, and these four are new: make sure each one keeps its own character.
const NEW: StyleId[] = ['house', 'drill', 'afrobeats', 'rnb']
check('all genres are listed', NEW.every((id) => STYLES.some((s) => s.id === id)), STYLES.map((s) => s.id).join(','))
const beatOf = (id: StyleId, seed = 0) => makeBeat(id, song.key, song.chords, song.melody, grid.bars, seed)
const inBar = (hits: { step: number }[], bar: number) => hits.filter((h) => Math.floor(h.step / 16) === bar).map((h) => h.step - bar * 16)

const house = beatOf('house')
check('house: four-on-the-floor kick', [0, 1, 2, 3].every((b) => inBar(house.drums.filter((d) => d.type === 'kick'), b).join() === '0,4,8,12'))
check('house: clap on 2 and 4', [0, 1, 2].every((b) => inBar(house.drums.filter((d) => d.type === 'snare'), b).join() === '4,12'))
check('house: bass sits on the off-beats', house.bass.every((b) => b.step % 4 === 2))

const drill = beatOf('drill')
check('drill: half-time snare on beat 3 every bar', [0, 1, 2, 3].every((b) => inBar(drill.drums.filter((d) => d.type === 'snare'), b).includes(8)))
check('drill: has triplet hats', drill.drums.some((d) => d.type === 'hat' && Math.abs(d.step * 3 - Math.round(d.step * 3)) < 1e-9 && !Number.isInteger(d.step)))
check('drill: 808 slides off the root (to the fifth) at the end of odd bars', drill.bass.some((b) => b.midi % 12 !== song.chords[Math.floor(b.step / 16)].rootPc))

const afro = beatOf('afrobeats')
check('afrobeats: shaker on every 16th', [0, 1, 2, 3].every((b) => inBar(afro.drums.filter((d) => d.type === 'hat'), b).length === 16))
check('afrobeats: kick is syncopated (not only on the beat)', afro.drums.some((d) => d.type === 'kick' && d.step % 4 !== 0))

const rnb = beatOf('rnb')
check('r&b: 9th chords (5 notes)', rnb.chords.every((c) => c.midis.length === 5))
check('r&b: snaps on 2 and 4', [0, 1, 2].every((b) => inBar(rnb.drums.filter((d) => d.type === 'snare'), b).join() === '4,12'))

for (const id of NEW) {
  const distinct = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((seed) => JSON.stringify(beatOf(id, seed))))
  check(`${id}: "new groove" gives other variations`, distinct.size >= 2, `${distinct.size}/8 distinct`)
  check(`${id}: same seed → same beat`, JSON.stringify(beatOf(id, 5)) === JSON.stringify(beatOf(id, 5)))
}

// Tempo: a hum keeps its tempo when it fits the genre, otherwise it moves to the nearest edge.
for (const s of STYLES) {
  check(`${s.name}: suggested tempo is inside its range`, s.suggestedBpm >= s.tempo[0] && s.suggestedBpm <= s.tempo[1])
  check(`${s.name}: range fits the BPM fader (60–140)`, s.tempo[0] >= 60 && s.tempo[1] <= 140)
}
check('bpmFor keeps a tempo that fits', bpmFor('lofi', 85) === 85)
check('bpmFor pulls a slow hum up for house', bpmFor('house', 85) === 118)
check('bpmFor pulls a fast hum down for r&b', bpmFor('rnb', 95) === 82)

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)

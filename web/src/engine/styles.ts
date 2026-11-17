// Hum → full beat. Each style turns (key, chords, your melody) into drums, bass and
// chord parts using that genre's conventions. Patterns are written from general genre
// knowledge (where kicks/snares/hats usually sit), not copied from any song.
//
// Pattern strings: one char per 16th note. 'X' = accent, 'x' = normal, 'o' = ghost, '.' = rest.

import { scalePcs } from './key.ts'
import { type Chord, type ChordEvent, type DrumHit, type DrumType, type Key, type Note, STEPS_PER_BAR } from './types.ts'
import grooves from './grooves.json' with { type: 'json' }

// ---------- learned grooves (see scripts/train-grooves.py)

type LearnedHit = [DrumType, number, number, number] // voice, step, velocity, microtiming
type LearnedPattern = { count: number; hits: LearnedHit[] }
const GROOVES = grooves.groups as unknown as Record<'lofi' | 'boombap', { patterns: LearnedPattern[] }>

/** Small seeded PRNG so the same hum + seed always gives the same beat. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Pick a real groove, weighted by how often drummers played it. */
function pickGroove(group: 'lofi' | 'boombap', rand: () => number): LearnedPattern {
  const ps = GROOVES[group].patterns
  const total = ps.reduce((s, p) => s + p.count, 0)
  let r = rand() * total
  for (const p of ps) if ((r -= p.count) <= 0) return p
  return ps[0]
}

function placeGroove(p: LearnedPattern, bar: number, out: DrumHit[], velScale = 1) {
  for (const [type, step, velocity, offset] of p.hits) {
    out.push({ step: bar * STEPS_PER_BAR + step, type, velocity: Math.min(1, velocity * velScale), offset })
  }
}

/** 4-bar phrase from real grooves: A A A B (B = a different groove, acts like a turnaround). */
function learnedDrums(group: 'lofi' | 'boombap', bars: number, rand: () => number): DrumHit[] {
  const a = pickGroove(group, rand)
  let b = pickGroove(group, rand)
  for (let i = 0; i < 4 && b === a; i++) b = pickGroove(group, rand)
  const out: DrumHit[] = []
  for (let bar = 0; bar < bars; bar++) placeGroove(bar === bars - 1 ? b : a, bar, out, 1.1)
  return out
}

export type StyleId = 'lofi' | 'trap' | 'boombap' | 'house' | 'drill' | 'afrobeats' | 'rnb'

export type StyleInfo = {
  id: StyleId
  name: string
  emoji: string
  blurb: string // one plain line, shown in the genre picker
  swing: number // fraction of a 16th that off-beat 16ths are delayed
  suggestedBpm: number
  tempo: [number, number] // a hum outside this range is pulled to its nearest edge
  /** learned = real drummers (grooves.json), written = hand-written variations, fixed = one groove */
  groove: 'learned' | 'written' | 'fixed'
}

export const STYLES: StyleInfo[] = [
  { id: 'lofi', name: 'Lo-fi', emoji: '🌙', blurb: 'Lazy swing, warm keys, dusty drums', swing: 0.3, suggestedBpm: 80, tempo: [70, 92], groove: 'learned' },
  { id: 'trap', name: 'Trap', emoji: '🔥', blurb: '808s, hi-hat rolls, half-time snare', swing: 0, suggestedBpm: 70, tempo: [60, 78], groove: 'fixed' },
  { id: 'boombap', name: 'Boom Bap', emoji: '📼', blurb: 'Hard kicks, piano stabs, head-nod swing', swing: 0.2, suggestedBpm: 90, tempo: [84, 98], groove: 'learned' },
  { id: 'house', name: 'House', emoji: '🪩', blurb: 'Kick on every beat, open hats, piano stabs', swing: 0.08, suggestedBpm: 122, tempo: [118, 128], groove: 'written' },
  { id: 'drill', name: 'Drill', emoji: '🌧️', blurb: 'Dark piano, sliding 808s, bouncy late snares', swing: 0, suggestedBpm: 70, tempo: [68, 74], groove: 'written' },
  { id: 'afrobeats', name: 'Afrobeats', emoji: '🌴', blurb: 'Bouncy drums, shaker and congas, bright marimba', swing: 0.12, suggestedBpm: 104, tempo: [98, 112], groove: 'written' },
  { id: 'rnb', name: 'R&B', emoji: '🕯️', blurb: 'Slow and smooth: soft keys, finger snaps, round bass', swing: 0.18, suggestedBpm: 72, tempo: [64, 82], groove: 'written' },
]

export const styleInfo = (id: StyleId) => STYLES.find((s) => s.id === id)!

/** The tempo a hum gets in a style: as hummed if it fits, otherwise the nearest edge of the style's range. */
export function bpmFor(style: StyleId, hummedBpm: number): number {
  const [lo, hi] = styleInfo(style).tempo
  return Math.min(hi, Math.max(lo, Math.round(hummedBpm)))
}

export type Beat = {
  drums: DrumHit[]
  bass: Note[]
  chords: ChordEvent[]
}

const VEL: Record<string, number> = { X: 1, x: 0.8, o: 0.4 }

function pattern(type: DrumType, bar: number, p: string, out: DrumHit[]) {
  for (let i = 0; i < p.length; i++) {
    const v = VEL[p[i]]
    if (v) out.push({ step: bar * STEPS_PER_BAR + i, type, velocity: v })
  }
}

/** Melody onsets on 8th-note positions in a bar — used to make kicks follow your hum. */
function melodyKickSpots(melody: Note[], bar: number, avoid: number[]): number[] {
  const lo = bar * STEPS_PER_BAR
  return melody
    .filter((n) => n.step >= lo && n.step < lo + STEPS_PER_BAR && n.step % 2 === 0)
    .map((n) => n.step - lo)
    .filter((s) => !avoid.includes(s))
    .slice(0, 2)
}

// ---------- voicings

function seventhPc(key: Key, rootPc: number): number {
  const pcs = scalePcs(key)
  const deg = pcs.indexOf(rootPc)
  return pcs[(deg + 6) % 7]
}

/** Place pitch classes in a comfortable keys register (around E3–A4), close voicing. */
function voice(pcs: number[], low = 52): number[] {
  return pcs.map((pc) => low + ((pc - low) % 12 + 12) % 12).sort((a, b) => a - b)
}

const bassNote = (pc: number, low: number) => low + ((pc - low) % 12 + 12) % 12
const fifthPc = (c: Chord) => c.pcs[2]

// ---------- styles

function lofi(key: Key, chords: Chord[], _melody: Note[], bars: number, rand: () => number): Beat {
  const drums = learnedDrums('lofi', bars, rand)
  const bass: Note[] = []
  const ch: ChordEvent[] = []
  for (let b = 0; b < bars; b++) {
    const c = chords[b]
    // jazzy 7th chords held for the bar
    ch.push({ step: b * 16, length: 16, midis: voice([...c.pcs, seventhPc(key, c.rootPc)]) })
    const root = bassNote(c.rootPc, 33)
    bass.push(n(b * 16, 6, root), n(b * 16 + 6, 4, root), n(b * 16 + 10, 6, bassNote(fifthPc(c), 33)))
  }
  return { drums, bass, chords: ch }
}

function trap(_key: Key, chords: Chord[], melody: Note[], bars: number): Beat {
  const drums: DrumHit[] = []
  const bass: Note[] = []
  const ch: ChordEvent[] = []
  for (let b = 0; b < bars; b++) {
    const base = b * 16
    const kicks = [0, 7, 10, ...melodyKickSpots(melody, b, [8, 7, 0, 10])]
    for (const k of kicks) drums.push({ step: base + k, type: 'kick', velocity: k === 0 ? 1 : 0.85 })
    pattern('snare', b, '........X.......', drums) // half-time clap on beat 3
    // rolling hats: straight 16ths, with a 32nd/triplet roll at the end of every other bar
    for (let i = 0; i < 16; i++) {
      if (b % 2 === 1 && i >= 12) continue
      drums.push({ step: base + i, type: 'hat', velocity: i % 4 === 0 ? 0.9 : i % 2 ? 0.45 : 0.65 })
    }
    if (b % 2 === 1) {
      for (let r = 0; r < 8; r++) drums.push({ step: base + 12 + r * 0.5, type: 'hat', velocity: 0.35 + r * 0.07 })
    }
    const c = chords[b]
    // 808 on the kicks, holding until the next kick
    const sorted = [...new Set(kicks)].sort((a, c2) => a - c2)
    sorted.forEach((k, i) => {
      const end = sorted[i + 1] ?? 16
      bass.push(n(base + k, end - k, bassNote(c.rootPc, 28)))
    })
    // dark sustained pad, minor-leaning voicing an octave up
    ch.push({ step: base, length: 16, midis: voice(c.pcs, 55) })
  }
  return { drums, bass, chords: ch }
}

function boombap(_key: Key, chords: Chord[], _melody: Note[], bars: number, rand: () => number): Beat {
  const drums = learnedDrums('boombap', bars, rand)
  const bass: Note[] = []
  const ch: ChordEvent[] = []
  for (let b = 0; b < bars; b++) {
    const base = b * 16
    const c = chords[b]
    // chopped piano stabs
    const v = voice(c.pcs, 55)
    ch.push({ step: base, length: 3, midis: v }, { step: base + 7, length: 2, midis: v }, { step: base + 10, length: 4, midis: v })
    const root = bassNote(c.rootPc, 33)
    bass.push(n(base, 7, root), n(base + 10, 3, root), n(base + 13, 3, bassNote(fifthPc(c), 33)))
  }
  return { drums, bass, chords: ch }
}

// ---------- hand-written styles (general genre conventions, not copied from any song)
// Each has a few variations; the seed picks one, so "new groove" re-rolls them.

const pick = <T,>(xs: T[], rand: () => number): T => xs[Math.floor(rand() * xs.length)]
const ninthPc = (key: Key, rootPc: number) => {
  const pcs = scalePcs(key)
  return pcs[(pcs.indexOf(rootPc) + 1) % 7]
}

function house(key: Key, chords: Chord[], _melody: Note[], bars: number, rand: () => number): Beat {
  const drums: DrumHit[] = []
  const bass: Note[] = []
  const ch: ChordEvent[] = []
  // hats: X = open hat (long), o = closed (short) — the house kit picks by velocity
  const hats = pick(['..X...X...X...X.', 'o.Xoo.Xoo.Xoo.Xo'], rand)
  const stabs = pick([[[0, 2], [3, 2], [6, 2], [10, 2], [12, 2]], [[0, 6], [6, 2], [10, 2], [14, 2]]], rand)
  const walk = rand() < 0.5
  for (let b = 0; b < bars; b++) {
    const base = b * 16
    const last = b === bars - 1
    pattern('kick', b, 'X...X...X...X...', drums) // four on the floor
    pattern('snare', b, last ? '....X.......X.xX' : '....X.......X...', drums) // clap on 2 and 4, a little fill at the end
    pattern('hat', b, hats, drums)
    const c = chords[b]
    const v = voice([...c.pcs, seventhPc(key, c.rootPc)], 55)
    for (const [s, len] of stabs) ch.push({ step: base + s, length: len, midis: v })
    const root = bassNote(c.rootPc, 33)
    // off-beat bass: the "and" of every beat
    ;[2, 6, 10, 14].forEach((s, i) => bass.push(n(base + s, 2, walk && i === 2 ? bassNote(fifthPc(c), 33) : root)))
  }
  return { drums, bass, chords: ch }
}

function drill(_key: Key, chords: Chord[], _melody: Note[], bars: number, rand: () => number): Beat {
  const drums: DrumHit[] = []
  const bass: Note[] = []
  const ch: ChordEvent[] = []
  const kickB = pick(['X..x......X.....', 'X.....x...X..x..', 'X.........X...x.'], rand)
  for (let b = 0; b < bars; b++) {
    const base = b * 16
    const odd = b % 2 === 1
    const kicks = odd ? kickB : 'X.........X.....'
    pattern('kick', b, kicks, drums)
    // half-time snare on beat 3, plus the late bounce snare every other bar
    pattern('snare', b, odd ? '........X....x..' : '........X.......', drums)
    // 8th-note hats with triplet flurries on the odd bars
    for (let i = 0; i < 16; i += 2) {
      if (odd && i >= 8 && i < 12) continue
      drums.push({ step: base + i, type: 'hat', velocity: i % 4 === 0 ? 0.85 : 0.55 })
    }
    if (odd) for (let t = 0; t < 6; t++) drums.push({ step: base + 8 + (t * 2) / 3, type: 'hat', velocity: 0.45 + (t % 3) * 0.15 })
    // sliding 808: each kick holds until the next; the last one in odd bars slides to the fifth
    const c = chords[b]
    const at = [...kicks].flatMap((x, i) => (x === '.' ? [] : [i]))
    at.forEach((k, i) => {
      const end = at[i + 1] ?? 16
      const slide = odd && i === at.length - 1
      bass.push(n(base + k, end - k, bassNote(slide ? fifthPc(c) : c.rootPc, 28)))
    })
    // dark piano: chord, then a re-hit on the "and" of beat 3
    const v = voice(c.pcs, 52)
    ch.push({ step: base, length: 10, midis: v }, { step: base + 10, length: 6, midis: v })
  }
  return { drums, bass, chords: ch }
}

function afrobeats(_key: Key, chords: Chord[], _melody: Note[], bars: number, rand: () => number): Beat {
  const drums: DrumHit[] = []
  const bass: Note[] = []
  const ch: ChordEvent[] = []
  const kick = pick(['X.....x.X.....x.', 'X..x....X..x..x.'], rand)
  const conga = pick(['...x..X....x..X.', '..x..X....x.X..x'], rand) // the "snare" voice is a conga in this kit
  const plucks = pick([[2, 6, 10, 14], [0, 3, 6, 10, 13]], rand)
  for (let b = 0; b < bars; b++) {
    const base = b * 16
    pattern('kick', b, kick, drums)
    pattern('snare', b, conga, drums)
    // shaker: every 16th, pushed on the off-beat 8ths
    for (let i = 0; i < 16; i++) drums.push({ step: base + i, type: 'hat', velocity: i % 4 === 2 ? 0.9 : i % 2 ? 0.5 : 0.35 })
    const c = chords[b]
    const root = bassNote(c.rootPc, 33)
    const fifth = bassNote(fifthPc(c), 33)
    bass.push(n(base, 3, root), n(base + 3, 3, root), n(base + 6, 2, fifth), n(base + 10, 2, root), n(base + 12, 3, fifth))
    const v = voice(c.pcs, 57)
    for (const s of plucks) ch.push({ step: base + s, length: 2, midis: v })
  }
  return { drums, bass, chords: ch }
}

function rnb(key: Key, chords: Chord[], _melody: Note[], bars: number, rand: () => number): Beat {
  const drums: DrumHit[] = []
  const bass: Note[] = []
  const ch: ChordEvent[] = []
  const kick = pick(['X......x..X.....', 'X.........Xx....', 'X..x......X..x..'], rand)
  for (let b = 0; b < bars; b++) {
    const base = b * 16
    pattern('kick', b, kick, drums)
    pattern('snare', b, b === bars - 1 ? '....X.......X..o' : '....X.......X...', drums) // finger snaps on 2 and 4
    pattern('hat', b, 'x.o.x.o.x.o.x.ox', drums)
    const c = chords[b]
    // lush 9th chords, strummed (see band.ts), with a soft re-hit
    const v = voice([...c.pcs, seventhPc(key, c.rootPc), ninthPc(key, c.rootPc)], 52)
    ch.push({ step: base, length: 10, midis: v }, { step: base + 10, length: 6, midis: v })
    // round bass: root, the fifth, then a half-step walk into the next chord
    const next = chords[(b + 1) % bars]
    bass.push(n(base, 10, bassNote(c.rootPc, 33)), n(base + 10, 4, bassNote(fifthPc(c), 33)), n(base + 14, 2, bassNote(next.rootPc, 34) - 1))
  }
  return { drums, bass, chords: ch }
}

const n = (step: number, length: number, midi: number): Note => ({ step, length, midi, rawMidi: midi })

/** Same hum + same seed → same beat. Change the seed to re-roll the groove. */
export function makeBeat(style: StyleId, key: Key, chords: Chord[], melody: Note[], bars: number, seed = 0): Beat {
  const hash = melody.reduce((h, n) => (Math.imul(h, 31) + n.step * 131 + n.midi) | 0, seed * 7919 + 17)
  const rand = rng(hash)
  switch (style) {
    case 'trap':
      return trap(key, chords, melody, bars)
    case 'boombap':
      return boombap(key, chords, melody, bars, rand)
    case 'house':
      return house(key, chords, melody, bars, rand)
    case 'drill':
      return drill(key, chords, melody, bars, rand)
    case 'afrobeats':
      return afrobeats(key, chords, melody, bars, rand)
    case 'rnb':
      return rnb(key, chords, melody, bars, rand)
    default:
      return lofi(key, chords, melody, bars, rand)
  }
}


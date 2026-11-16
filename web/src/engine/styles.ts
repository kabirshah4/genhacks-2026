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

export type StyleId = 'lofi' | 'trap' | 'boombap'

export type StyleInfo = {
  id: StyleId
  name: string
  emoji: string
  blurb: string
  swing: number // fraction of a 16th that off-beat 16ths are delayed
  suggestedBpm: number
}

export const STYLES: StyleInfo[] = [
  { id: 'lofi', name: 'Lo-fi', emoji: '🌙', blurb: 'Lazy swing, warm keys, dusty drums', swing: 0.3, suggestedBpm: 80 },
  { id: 'trap', name: 'Trap', emoji: '🔥', blurb: '808s, hi-hat rolls, half-time snare', swing: 0, suggestedBpm: 70 },
  { id: 'boombap', name: 'Boom Bap', emoji: '📼', blurb: 'Hard kicks, piano stabs, head-nod swing', swing: 0.2, suggestedBpm: 90 },
]

export const styleInfo = (id: StyleId) => STYLES.find((s) => s.id === id)!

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

const n = (step: number, length: number, midi: number): Note => ({ step, length, midi, rawMidi: midi })

/** Same hum + same seed → same beat. Change the seed to re-roll the groove. */
export function makeBeat(style: StyleId, key: Key, chords: Chord[], melody: Note[], bars: number, seed = 0): Beat {
  const hash = melody.reduce((h, n) => (Math.imul(h, 31) + n.step * 131 + n.midi) | 0, seed * 7919 + 17)
  const rand = rng(hash)
  if (style === 'trap') return trap(key, chords, melody, bars)
  if (style === 'boombap') return boombap(key, chords, melody, bars, rand)
  return lofi(key, chords, melody, bars, rand)
}


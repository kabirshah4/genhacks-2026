// Pick one chord per bar from the key's diatonic triads — no theory knowledge needed:
// the chord sharing the most (duration-weighted) notes with that bar wins.

import { NOTE_NAMES, scalePcs } from './key.ts'
import { type Chord, type Key, type Note, STEPS_PER_BAR } from './types.ts'

function diatonicTriads(key: Key) {
  const pcs = scalePcs(key)
  return pcs.map((root, i) => {
    const third = pcs[(i + 2) % 7]
    const fifth = pcs[(i + 4) % 7]
    const interval = (third - root + 12) % 12
    const fifthInt = (fifth - root + 12) % 12
    const quality = fifthInt === 6 ? 'dim' : interval === 3 ? 'm' : ''
    return { degree: i, rootPc: root, pcs: [root, third, fifth], name: NOTE_NAMES[root] + quality, dim: fifthInt === 6 }
  })
}

export function pickChords(notes: Note[], key: Key, bars: number): Chord[] {
  const triads = diatonicTriads(key)
  const chords: Chord[] = []
  for (let bar = 0; bar < bars; bar++) {
    const lo = bar * STEPS_PER_BAR
    const hi = lo + STEPS_PER_BAR
    let best = triads[0]
    let bestScore = -Infinity
    for (const t of triads) {
      if (t.dim) continue // diminished chords sound odd as a default
      let score = 0
      for (const n of notes) {
        const overlap = Math.min(hi, n.step + n.length) - Math.max(lo, n.step)
        if (overlap <= 0) continue
        const pc = ((n.midi % 12) + 12) % 12
        if (pc === t.rootPc) score += overlap * 1.2
        else if (t.pcs.includes(pc)) score += overlap
        else score -= overlap * 0.5
      }
      // Gentle pulls toward the home chord at the start/end, and toward I/IV/V/vi generally.
      if (t.degree === 0 && (bar === 0 || bar === bars - 1)) score += 3
      if ([0, 3, 4, 5].includes(t.degree)) score += 0.5
      // Beats sound better when the harmony moves: penalize repeating the previous chord.
      if (chords.length && chords[chords.length - 1].rootPc === t.rootPc) score -= 4
      if (score > bestScore) {
        bestScore = score
        best = t
      }
    }
    chords.push({ bar, rootPc: best.rootPc, pcs: best.pcs, name: best.name })
  }
  return chords
}

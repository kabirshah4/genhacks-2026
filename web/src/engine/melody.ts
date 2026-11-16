// Hum → grid-snapped notes.
//
// 1. Split the pitch track into note segments (silence gaps, volume dips, pitch jumps).
// 2. Each segment's median pitch is the note's pitch.
// 3. Snap start/end to the 16th-note grid and make it monophonic.
// Key detection + scale snapping happen afterwards (see analyze.ts) so melody and
// bass can share one key.

import type { PitchFrame } from './pitch.ts'
import { type Grid, type Note, stepSeconds, totalSteps } from './types.ts'
import { median } from './dsp.ts'

type Segment = { start: number; end: number; pitches: number[] }

const MIN_NOTE_SEC = 0.07
const JUMP_SEMITONES = 0.8
const JUMP_FRAMES = 3

export function segmentNotes(frames: PitchFrame[]): Segment[] {
  const segs: Segment[] = []
  let cur: Segment | null = null
  let curPeak = 0
  let jumpRun = 0

  const close = () => {
    if (cur && cur.end - cur.start >= MIN_NOTE_SEC && cur.pitches.length >= 3) segs.push(cur)
    cur = null
    curPeak = 0
    jumpRun = 0
  }

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]
    if (f.midi === null) {
      close()
      continue
    }
    if (!cur) {
      cur = { start: f.time, end: f.time, pitches: [f.midi] }
      curPeak = f.rms
      continue
    }
    // Re-articulation of the same pitch: volume dips then rises again ("da-da").
    if (f.rms < curPeak * 0.3) {
      close()
      continue
    }
    curPeak = Math.max(curPeak, f.rms)

    const ref = median(cur.pitches.slice(-8))
    if (Math.abs(f.midi - ref) > JUMP_SEMITONES) {
      jumpRun++
      if (jumpRun >= JUMP_FRAMES) {
        // Pitch moved and stayed moved: start a new note where the jump began.
        const splitAt = cur.pitches.length - (jumpRun - 1)
        const moved: number[] = cur.pitches.splice(splitAt)
        const startTime = frames[i - (jumpRun - 1)].time
        cur.end = startTime
        close() // keeps the previous note only if it was long enough
        cur = { start: startTime, end: f.time, pitches: [...moved] }
        curPeak = f.rms
        continue
      }
    } else {
      jumpRun = 0
    }
    cur.pitches.push(f.midi)
    cur.end = f.time
  }
  close()
  return segs
}

/** Quantize segments to the grid. `gridStart` = seconds into the buffer where step 0 sits. */
export function quantize(segs: Segment[], grid: Grid, gridStart: number): Note[] {
  const sd = stepSeconds(grid)
  const maxStep = totalSteps(grid)
  const notes: Note[] = []
  for (const s of segs) {
    const step = Math.round((s.start - gridStart) / sd)
    let end = Math.round((s.end - gridStart) / sd)
    if (end <= step) end = step + 1
    if (step < 0 || step >= maxStep) continue
    notes.push({ step, length: Math.min(end, maxStep) - step, midi: Math.round(median(s.pitches)), rawMidi: median(s.pitches) })
  }
  // Monophonic: when two notes land on the same step keep the longer one; trim overlaps.
  notes.sort((a, b) => a.step - b.step || b.length - a.length)
  const mono: Note[] = []
  for (const n of notes) {
    const prev = mono[mono.length - 1]
    if (prev && prev.step === n.step) continue
    if (prev && prev.step + prev.length > n.step) prev.length = n.step - prev.step
    mono.push(n)
  }
  return mono
}

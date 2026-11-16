// SAMPLE content for the Phase 1 look test. Real data (saved hums, discs and
// playlists) replaces this in Phase 3. The tune is run through the real engine,
// so the grids show genuine engine output.

import { arrange } from '@/engine/analyze.ts'
import { makeBeat, type StyleId } from '@/engine/styles.ts'
import type { Grid, Note } from '@/engine/types.ts'

export const SAMPLE_GRID: Grid = { bpm: 85, bars: 4 }

const n = (step: number, length: number, midi: number): Note => ({ step, length, midi, rawMidi: midi + 0.2 })
const tune: Note[] = [
  n(0, 4, 60), n(4, 4, 64), n(8, 4, 67), n(12, 4, 64), n(16, 8, 65), n(24, 8, 62),
  n(32, 4, 60), n(36, 2, 62), n(38, 2, 64), n(40, 8, 62), n(48, 8, 67), n(56, 8, 60),
]

export const SAMPLE_SONG = arrange(tune, [], SAMPLE_GRID)
export const sampleBeat = (style: StyleId, seed = 0) => makeBeat(style, SAMPLE_SONG.key, SAMPLE_SONG.chords, SAMPLE_SONG.melody, SAMPLE_GRID.bars, seed)
export const SAMPLE_CHORDS = SAMPLE_SONG.chords.map((c) => c.name).join(' – ')

export type CrateDisc = { id: string; title: string; style: StyleId; bpm: number; keyName: string; chords: string; playlists: string[] }

export const SAMPLE_CRATE: CrateDisc[] = [
  { id: 'd1', title: 'night bus', style: 'lofi', bpm: 85, keyName: 'C major', chords: 'C – Dm – G – C', playlists: ['late'] },
  { id: 'd2', title: 'kitchen hum', style: 'boombap', bpm: 92, keyName: 'A minor', chords: 'Am – F – C – G', playlists: ['late', 'gym'] },
  { id: 'd3', title: 'shower idea', style: 'trap', bpm: 70, keyName: 'F minor', chords: 'Fm – Db – Ab – Eb', playlists: ['gym'] },
  { id: 'd4', title: 'bike home', style: 'lofi', bpm: 78, keyName: 'G major', chords: 'G – Em – C – D', playlists: ['late', 'for maya'] },
  { id: 'd5', title: 'library', style: 'boombap', bpm: 88, keyName: 'D minor', chords: 'Dm – Bb – F – C', playlists: [] },
  { id: 'd6', title: 'warm up', style: 'trap', bpm: 72, keyName: 'E minor', chords: 'Em – C – G – D', playlists: ['gym', 'for maya'] },
]

export const SAMPLE_PLAYLISTS = ['late', 'gym', 'for maya']

export type Take = { id: string; title: string; kind: 'hum' | 'beatbox' | 'bass'; seconds: number; when: string; summary: string; seed: number }

export const SAMPLE_TAKES: Take[] = [
  { id: 't1', title: 'night bus', kind: 'hum', seconds: 11, when: 'today', summary: '12 notes · C major', seed: 3 },
  { id: 't2', title: 'boots n cats 2', kind: 'beatbox', seconds: 11, when: 'today', summary: '32 hits', seed: 7 },
  { id: 't3', title: 'low line', kind: 'bass', seconds: 11, when: 'yesterday', summary: '4 notes', seed: 11 },
  { id: 't4', title: 'kitchen hum', kind: 'hum', seconds: 11, when: 'nov 14', summary: '9 notes · A minor', seed: 19 },
  { id: 't5', title: 'shower idea', kind: 'hum', seconds: 11, when: 'nov 12', summary: '10 notes · F minor', seed: 23 },
]

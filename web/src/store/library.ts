// The user's library: discs (burned beats), takes (raw recordings) and playlists.
// Kept in memory for instant UI, written through to IndexedDB. Screens subscribe with
// useLibrary(); actions below are the only way to change it.

import { useSyncExternalStore } from 'react'
import type { StyleId } from '@/engine/styles.ts'
import type { DrumHit, Note } from '@/engine/types.ts'
import { del, get, getAll, put } from './db.ts'

export type Disc = {
  id: string
  title: string
  style: StyleId
  bpm: number
  seed: number // which real-drummer groove
  melody: Note[] // your hum, as notes
  bass?: Note[] // your own bass line, if you hummed one
  drums?: DrumHit[] // your own beatbox, if you recorded one
  takeId?: string // the recording it was burned from
  art?: string // custom cover (PNG data URL)
  playlists: string[]
  createdAt: number
  sample?: boolean // one of the starter discs
}

export type Take = {
  id: string
  title: string
  kind: 'hum' | 'beatbox' | 'bass'
  seconds: number
  peaks: number[] // ~120 values for the waveform
  summary: string // "12 notes · C major" / "32 hits"
  bpm?: number // tempo it was recorded at
  notes?: Note[] // what was heard (hum / bass)
  hits?: DrumHit[] // what was heard (beatbox)
  createdAt: number
}

/** A deleted disc, kept for TRASH_DAYS so it can be brought back. */
export type Trashed = { id: string; disc: Disc; deletedAt: number }
export const TRASH_DAYS = 30

export type Playlist = { id: string; name: string; createdAt: number }

type State = {
  ready: boolean
  discs: Disc[]
  takes: Take[]
  playlists: Playlist[]
  current: string | null
  trash: Trashed[] // newest first
  added: { id: string; at: number } | null // a disc that was just made (for the "added" moment)
}

// `current` = the disc last put in the HB-1; the Studio edits it.
let state: State = { ready: false, discs: [], takes: [], playlists: [], current: localStorage.getItem('murmur.current'), trash: [], added: null }
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const set = (next: Partial<State>) => {
  state = { ...state, ...next }
  emit()
}
const newest = <T extends { createdAt: number }>(a: T[]) => [...a].sort((x, y) => y.createdAt - x.createdAt)

export const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export const getLibrary = () => state

export function setCurrent(id: string | null) {
  if (id) localStorage.setItem('murmur.current', id)
  set({ current: id })
}

export function useLibrary(): State {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => state,
  )
}

// ---------------------------------------------------------------- loading

let loading: Promise<void> | null = null
/** Load everything once (and seed the starter discs on a brand-new library). */
export function loadLibrary(seed: () => Disc[]): Promise<void> {
  loading ??= (async () => {
    let [discs, takes, playlists] = await Promise.all([getAll<Disc>('discs'), getAll<Take>('takes'), getAll<Playlist>('playlists')])
    // recently deleted: drop anything older than TRASH_DAYS
    const cutoff = Date.now() - TRASH_DAYS * 86400e3
    const allTrash = await getAll<Trashed>('trash')
    const trash = allTrash.filter((t) => t.deletedAt >= cutoff).sort((a, b) => b.deletedAt - a.deletedAt)
    await Promise.all(allTrash.filter((t) => t.deletedAt < cutoff).map((t) => del('trash', t.id)))
    if (!discs.length && !takes.length && !localStorage.getItem('murmur.seeded')) {
      discs = seed()
      playlists = [
        { id: 'late', name: 'late', createdAt: 3 },
        { id: 'gym', name: 'gym', createdAt: 2 },
        { id: 'for maya', name: 'for maya', createdAt: 1 },
      ]
      await Promise.all([...discs.map((d) => put('discs', d)), ...playlists.map((p) => put('playlists', p))])
      localStorage.setItem('murmur.seeded', '1')
    }
    // carry over covers drawn before the save system existed
    try {
      const old = JSON.parse(localStorage.getItem('murmur.covers.v1') ?? localStorage.getItem('ghostband.covers.v1') ?? '{}') as Record<string, string>
      for (const d of discs)
        if (!d.art && old[d.id]) {
          d.art = old[d.id]
          await put('discs', d)
        }
      localStorage.removeItem('murmur.covers.v1')
    } catch {
      // nothing to migrate
    }
    set({ ready: true, discs: newest(discs), takes: newest(takes), playlists: newest(playlists), trash })
  })()
  return loading
}

// ---------------------------------------------------------------- discs

export async function saveDisc(d: Disc) {
  const isNew = !state.discs.some((x) => x.id === d.id) && !state.trash.some((t) => t.id === d.id)
  set({ discs: newest([d, ...state.discs.filter((x) => x.id !== d.id)]), ...(isNew && state.ready ? { added: { id: d.id, at: Date.now() } } : {}) })
  await put('discs', d)
}

/** Clear the "just added" moment once it has been shown. */
export function clearAdded() {
  if (state.added) set({ added: null })
}

export async function updateDisc(id: string, patch: Partial<Disc>) {
  const d = state.discs.find((x) => x.id === id)
  if (d) await saveDisc({ ...d, ...patch })
}

/** Moves a disc to Recently deleted (kept TRASH_DAYS days). */
export async function deleteDisc(id: string) {
  const d = state.discs.find((x) => x.id === id)
  if (!d) return
  const item: Trashed = { id, disc: d, deletedAt: Date.now() }
  set({ discs: state.discs.filter((x) => x.id !== id), trash: [item, ...state.trash.filter((t) => t.id !== id)] })
  await put('trash', item)
  await del('discs', id)
}

/** Brings a disc back from Recently deleted. */
export async function restoreDisc(id: string) {
  const t = state.trash.find((x) => x.id === id)
  if (!t) return
  set({ trash: state.trash.filter((x) => x.id !== id), discs: newest([t.disc, ...state.discs.filter((x) => x.id !== id)]) })
  await put('discs', t.disc)
  await del('trash', id)
}

/** Deletes a disc for good (from Recently deleted). */
export async function purgeDisc(id: string) {
  set({ trash: state.trash.filter((x) => x.id !== id) })
  await del('trash', id)
}

// ---------------------------------------------------------------- takes (raw audio lives in its own store)

export async function saveTake(t: Take, audio: Blob) {
  set({ takes: newest([t, ...state.takes.filter((x) => x.id !== t.id)]) })
  await Promise.all([put('takes', t), put('audio', { id: t.id, blob: audio })])
}

export async function updateTake(id: string, patch: Partial<Take>) {
  const t = state.takes.find((x) => x.id === id)
  if (!t) return
  const next = { ...t, ...patch }
  set({ takes: state.takes.map((x) => (x.id === id ? next : x)) })
  await put('takes', next)
}

export async function deleteTake(id: string) {
  set({ takes: state.takes.filter((x) => x.id !== id) })
  await Promise.all([del('takes', id), del('audio', id)])
}

export async function takeAudio(id: string): Promise<Blob | undefined> {
  return (await get<{ id: string; blob: Blob }>('audio', id))?.blob
}

// ---------------------------------------------------------------- playlists

export async function createPlaylist(name: string) {
  const p: Playlist = { id: uid('pl'), name: name.trim().toLowerCase(), createdAt: Date.now() }
  set({ playlists: newest([p, ...state.playlists]) })
  await put('playlists', p)
  return p
}

export async function deletePlaylist(id: string) {
  set({ playlists: state.playlists.filter((p) => p.id !== id) })
  await del('playlists', id)
  for (const d of state.discs.filter((x) => x.playlists.includes(id))) await updateDisc(d.id, { playlists: d.playlists.filter((p) => p !== id) })
}

export async function togglePlaylist(discId: string, playlistId: string) {
  const d = state.discs.find((x) => x.id === discId)
  if (!d) return
  const on = d.playlists.includes(playlistId)
  await updateDisc(discId, { playlists: on ? d.playlists.filter((p) => p !== playlistId) : [...d.playlists, playlistId] })
}

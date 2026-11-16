// Custom disc covers drawn in the Crate. Kept in this browser (localStorage) for now;
// Phase 3 moves them into the IndexedDB save system with the rest of your discs.

import { useSyncExternalStore } from 'react'

const KEY = 'murmur.covers.v1'
const OLD_KEY = 'ghostband.covers.v1' // the app's earlier name: carry covers over
type Covers = Record<string, string> // disc uid → PNG data URL

let covers: Covers = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(OLD_KEY) ?? '{}') as Covers
  } catch {
    return {}
  }
})()
const subs = new Set<() => void>()

export function setCover(uid: string, dataUrl: string | null) {
  covers = { ...covers }
  if (dataUrl) covers[uid] = dataUrl
  else delete covers[uid]
  try {
    localStorage.setItem(KEY, JSON.stringify(covers))
  } catch {
    // storage full or blocked: the cover still shows for this session
  }
  subs.forEach((f) => f())
}

/** All custom covers; re-renders when one changes. */
export function useCovers(): Covers {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => covers,
  )
}

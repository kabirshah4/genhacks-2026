// Your Murmur account (server/src/accounts.ts): log in, then back up discs to the server or
// bring them back. The login token is kept in this browser; only note data is ever sent.

import { useSyncExternalStore } from 'react'
import { ROOMS_URL } from '@/ui/rooms.ts'
import { getLibrary, saveDisc, type Disc } from './library.ts'

export type User = {
  id: string
  email: string
  name: string
  createdAt: number
}

const TOKEN = 'murmur.token'
const USER = 'murmur.user'

let user: User | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(USER) ?? 'null')
  } catch {
    return null
  }
})()
const subs = new Set<() => void>()
const setUser = (u: User | null, token?: string) => {
  user = u
  if (u) localStorage.setItem(USER, JSON.stringify(u))
  else localStorage.removeItem(USER)
  if (token) localStorage.setItem(TOKEN, token)
  if (!u) localStorage.removeItem(TOKEN)
  subs.forEach((f) => f())
}

export const useAccount = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => user,
  )

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = localStorage.getItem(TOKEN)
  let res: Response
  try {
    res = await fetch(ROOMS_URL + path, {
      method,
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error("couldn't reach the Murmur server")
  }
  if (res.status === 401 && token) setUser(null) // the session ended
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ?? 'something went wrong')
  return data as T
}

export async function signUp(email: string, password: string, name: string) {
  const r = await call<{ user: User; token: string }>('POST', '/auth/signup', {
    email,
    password,
    name,
  })
  setUser(r.user, r.token)
}

export async function logIn(email: string, password: string) {
  const r = await call<{ user: User; token: string }>('POST', '/auth/login', {
    email,
    password,
  })
  setUser(r.user, r.token)
}

export async function logOut() {
  try {
    await call('POST', '/auth/logout')
  } finally {
    setUser(null)
  }
}

/** Checks the saved login is still good (call once when Settings opens). */
export async function refreshAccount() {
  if (!localStorage.getItem(TOKEN)) return
  try {
    setUser((await call<{ user: User }>('GET', '/auth/me')).user)
  } catch {
    // offline: keep showing who was logged in
  }
}

/** Sends every disc you made (not the starter ones) to your account. */
export async function backUpDiscs(): Promise<{
  saved: number
  failed: number
}> {
  let saved = 0
  let failed = 0
  for (const d of getLibrary().discs.filter((x) => !x.sample)) {
    const { id, title, style, bpm, seed, melody, bass, drums, art, createdAt } = d
    try {
      await call('PUT', `/me/discs/${encodeURIComponent(id)}`, {
        disc: {
          id,
          title,
          style,
          bpm,
          seed,
          melody,
          bass,
          drums,
          art,
          createdAt,
        },
      })
      saved++
    } catch {
      failed++
    }
  }
  return { saved, failed }
}

/** Brings your account's discs into this browser (adds new ones, refreshes ones you already have). */
export async function restoreDiscs(): Promise<number> {
  const { discs } = await call<{
    discs: (Omit<Disc, 'playlists'> & { updatedAt?: number })[]
  }>('GET', '/me/discs')
  const have = new Map(getLibrary().discs.map((d) => [d.id, d]))
  for (const { updatedAt: _, ...d } of discs)
    await saveDisc({
      ...d,
      playlists: have.get(d.id)?.playlists ?? [],
      takeId: have.get(d.id)?.takeId,
    })
  return discs.length
}

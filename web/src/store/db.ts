// Tiny IndexedDB wrapper: one database, a few object stores, promise-based.
// Everything stays in this browser; nothing is uploaded.

const NAME = 'murmur'
const VERSION = 1
export const STORES = ['discs', 'takes', 'playlists', 'audio'] as const
export type StoreName = (typeof STORES)[number]

let dbp: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION)
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: s === 'audio' ? 'id' : 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbp
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

export async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await open()
  return done(db.transaction(store).objectStore(store).getAll()) as Promise<T[]>
}

export async function get<T>(store: StoreName, id: string): Promise<T | undefined> {
  const db = await open()
  return done(db.transaction(store).objectStore(store).get(id)) as Promise<T | undefined>
}

export async function put<T>(store: StoreName, value: T): Promise<void> {
  const db = await open()
  await done(db.transaction(store, 'readwrite').objectStore(store).put(value))
}

export async function del(store: StoreName, id: string): Promise<void> {
  const db = await open()
  await done(db.transaction(store, 'readwrite').objectStore(store).delete(id))
}

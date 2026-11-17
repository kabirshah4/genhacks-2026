// Murmur accounts: sign up, log in, and keep your discs on the server.
//
//   POST   /auth/signup      { email, password, name? } → 201 { user, token }
//   POST   /auth/login       { email, password }        → { user, token }
//   POST   /auth/logout      (Bearer)                   → 204
//   GET    /auth/me          (Bearer)                   → { user }
//   GET    /me/discs         (Bearer)                   → { discs }
//   GET    /me/discs/:id     (Bearer)                   → { disc }
//   PUT    /me/discs/:id     (Bearer) { disc }          → { disc }   (create or replace)
//   DELETE /me/discs/:id     (Bearer)                   → 204
//
// How it stays safe:
// - Passwords are never stored. We keep a PBKDF2-SHA256 hash (100k rounds, the most Workers
//   allow) with a random salt per user, and compare in constant time.
// - A session is a random 32-byte token sent as `Authorization: Bearer <token>`. The server only
//   stores its SHA-256, so a leaked database can't be used to log in. Sessions last 30 days.
//   A header (not a cookie) because the web app and this server live on different sites, where
//   browsers increasingly block cookies, and a header can't be forged by another site (no CSRF).
// - Login and signup are rate limited per IP and per email; every input is checked and rebuilt.
// - Discs hold note data only (never audio). One Durable Object with SQLite stores everything.

import { DurableObject } from 'cloudflare:workers'

type Env = { ACCOUNTS: DurableObjectNamespace<Accounts> }

export type User = { id: string; email: string; name: string; createdAt: number }

const SESSION_MS = 30 * 24 * 60 * 60 * 1000
const PBKDF2_ROUNDS = 100_000 // Workers' WebCrypto caps PBKDF2 at 100,000
const MAX_AUTH_BODY = 4 * 1024
const MAX_DISC_BODY = 512 * 1024
const MAX_DISCS = 300
const MAX_EVENTS = 512
const MAX_ART = 300 * 1024

// rate limits: [attempts, window]
const LOGIN_PER_IP = [30, 15 * 60_000] as const
const LOGIN_FAILS_PER_EMAIL = [8, 15 * 60_000] as const
const SIGNUP_PER_IP = [10, 60 * 60_000] as const

// ---------------------------------------------------------------- small helpers

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message)
}

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
const unb64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const randomB64 = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)))
const sha256 = async (s: string) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, rounds: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256))
}

/** "pbkdf2-sha256$rounds$salt$hash" */
async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2-sha256$${PBKDF2_ROUNDS}$${b64url(salt)}$${b64url(await pbkdf2(password, salt, PBKDF2_ROUNDS))}`
}

// Checked against when the email doesn't exist, so "no such user" takes as long as "wrong password".
const DUMMY_HASH = `pbkdf2-sha256$${PBKDF2_ROUNDS}$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`

async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [algo, rounds, salt, hash] = stored.split('$')
  if (algo !== 'pbkdf2-sha256' || !salt || !hash) return false
  const got = await pbkdf2(password, unb64url(salt), Number(rounds))
  const want = unb64url(hash)
  if (got.length !== want.length) return false
  let diff = 0 // constant time: always look at every byte
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i]
  return diff === 0
}

async function readJson(req: Request, max: number): Promise<Record<string, unknown>> {
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) fail(415, 'send JSON')
  const text = await req.text()
  if (text.length > max) fail(413, 'too big')
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    fail(400, 'bad JSON')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'expected an object')
  return body as Record<string, unknown>
}

// ---------------------------------------------------------------- input checks

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/

function cleanEmail(v: unknown): string {
  const email = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if (email.length > 254 || !EMAIL.test(email)) fail(400, 'that email doesn’t look right')
  return email
}

function cleanPassword(v: unknown): string {
  if (typeof v !== 'string' || v.length < 8) fail(400, 'password needs at least 8 characters')
  if ((v as string).length > 128) fail(400, 'password is too long (128 max)')
  return v as string
}

function cleanName(v: unknown, email: string): string {
  const name = (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, 24)
  return name || email.split('@')[0].slice(0, 24)
}

const num = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) fail(400, `bad ${what}`)
  return v as number
}

const events = (v: unknown, what: string): unknown[] => {
  if (!Array.isArray(v) || v.length > MAX_EVENTS) fail(400, `bad ${what}`)
  return v as unknown[]
}

const cleanNotes = (v: unknown, what: string) =>
  events(v, what).map((n) => {
    const o = (n ?? {}) as Record<string, unknown>
    return {
      step: num(o.step, 0, 4096, `${what} step`),
      length: num(o.length, 0, 4096, `${what} length`),
      midi: num(o.midi, 0, 127, `${what} pitch`),
      rawMidi: num(o.rawMidi ?? o.midi, 0, 127, `${what} pitch`),
    }
  })

const DRUMS = ['kick', 'snare', 'hat']
const cleanDrums = (v: unknown) =>
  events(v, 'drums').map((h) => {
    const o = (h ?? {}) as Record<string, unknown>
    if (!DRUMS.includes(o.type as string)) fail(400, 'bad drum type')
    return {
      step: num(o.step, 0, 4096, 'drum step'),
      type: o.type as string,
      ...(o.velocity !== undefined && { velocity: num(o.velocity, 0, 1, 'drum velocity') }),
      ...(o.offset !== undefined && { offset: num(o.offset, -1, 1, 'drum offset') }),
    }
  })

const DISC_ID = /^[A-Za-z0-9_-]{1,40}$/
const STYLE = /^[a-z0-9_-]{1,24}$/ // new genres can arrive without a server change
const ART = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/

export type SavedDisc = {
  id: string
  title: string
  style: string
  bpm: number
  seed: number
  melody: ReturnType<typeof cleanNotes>
  bass?: ReturnType<typeof cleanNotes>
  drums?: ReturnType<typeof cleanDrums>
  art?: string
  createdAt: number
  updatedAt: number
}

/** Rebuilds a disc from only the fields we know, so nothing unexpected (like audio) is stored. */
function cleanDisc(id: string, v: unknown): SavedDisc {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'expected { disc: {...} }')
  const d = v as Record<string, unknown>
  if (d.id !== undefined && d.id !== id) fail(400, 'disc id doesn’t match the URL')
  const title = (typeof d.title === 'string' ? d.title : '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'untitled'
  if (typeof d.style !== 'string' || !STYLE.test(d.style)) fail(400, 'bad style')
  if (d.art !== undefined && (typeof d.art !== 'string' || d.art.length > MAX_ART || !ART.test(d.art))) fail(400, 'bad cover art')
  const now = Date.now()
  return {
    id,
    title,
    style: d.style as string,
    bpm: Math.round(num(d.bpm, 40, 220, 'bpm')),
    seed: Math.trunc(num(d.seed ?? 0, 0, 2 ** 31, 'seed')),
    melody: cleanNotes(d.melody ?? [], 'melody'),
    ...(d.bass !== undefined && { bass: cleanNotes(d.bass, 'bass') }),
    ...(d.drums !== undefined && { drums: cleanDrums(d.drums) }),
    ...(d.art !== undefined && { art: d.art as string }),
    createdAt: typeof d.createdAt === 'number' && Number.isFinite(d.createdAt) && d.createdAt > 0 && d.createdAt <= now ? Math.trunc(d.createdAt) : now,
    updatedAt: now,
  }
}

// ---------------------------------------------------------------- routes (run in the Worker)

const accounts = (env: Env) => env.ACCOUNTS.getByName('accounts')

const clientIp = (req: Request) => req.headers.get('CF-Connecting-IP') ?? 'local'

async function startSession(env: Env, userId: string) {
  const token = randomB64(32)
  await accounts(env).createSession(await sha256(token), userId, Date.now() + SESSION_MS)
  return token
}

async function requireUser(req: Request, env: Env): Promise<{ user: User; tokenHash: string }> {
  const m = (req.headers.get('Authorization') ?? '').match(/^Bearer ([A-Za-z0-9_-]{43})$/)
  if (!m) fail(401, 'log in first')
  const tokenHash = await sha256(m![1])
  const user = await accounts(env).userForSession(tokenHash)
  if (!user) fail(401, 'your session ended, log in again')
  return { user: user!, tokenHash }
}

/** Handles /auth/* and /me/*. Returns null for any other path. */
export async function handleAccounts(req: Request, env: Env, headers: Record<string, string>): Promise<Response | null> {
  const { pathname } = new URL(req.url)
  if (!pathname.startsWith('/auth/') && !pathname.startsWith('/me/')) return null
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers })
  try {
    const route = `${req.method} ${pathname}`
    const db = accounts(env)

    if (route === 'POST /auth/signup') {
      if (!(await db.hit(`signup:ip:${clientIp(req)}`, ...SIGNUP_PER_IP))) fail(429, 'too many sign-ups, try again later')
      const body = await readJson(req, MAX_AUTH_BODY)
      const email = cleanEmail(body.email)
      const password = cleanPassword(body.password)
      const user: User = { id: `u_${randomB64(12)}`, email, name: cleanName(body.name, email), createdAt: Date.now() }
      if (!(await db.createUser(user, await hashPassword(password)))) fail(409, 'that email already has an account')
      return json({ user, token: await startSession(env, user.id) }, 201)
    }

    if (route === 'POST /auth/login') {
      if (!(await db.hit(`login:ip:${clientIp(req)}`, ...LOGIN_PER_IP))) fail(429, 'too many tries, wait a few minutes')
      const body = await readJson(req, MAX_AUTH_BODY)
      const email = cleanEmail(body.email)
      if (typeof body.password !== 'string' || body.password.length > 128) fail(400, 'wrong email or password')
      const emailKey = `login:email:${email}`
      if (!(await db.underLimit(emailKey, ...LOGIN_FAILS_PER_EMAIL))) fail(429, 'too many wrong passwords, wait a few minutes')
      const found = await db.credentials(email)
      const ok = await checkPassword(body.password as string, found?.pw ?? DUMMY_HASH)
      if (!found || !ok) {
        await db.hit(emailKey, ...LOGIN_FAILS_PER_EMAIL)
        fail(401, 'wrong email or password')
      }
      await db.clearHits(emailKey)
      return json({ user: found!.user, token: await startSession(env, found!.user.id) })
    }

    if (route === 'POST /auth/logout') {
      const { tokenHash } = await requireUser(req, env)
      await db.deleteSession(tokenHash)
      return new Response(null, { status: 204, headers })
    }

    if (route === 'GET /auth/me') return json({ user: (await requireUser(req, env)).user })

    if (route === 'GET /me/discs') {
      const { user } = await requireUser(req, env)
      return json({ discs: await db.listDiscs(user.id) })
    }

    const m = pathname.match(/^\/me\/discs\/([^/]+)$/)
    if (m) {
      const id = decodeURIComponent(m[1])
      if (!DISC_ID.test(id)) fail(400, 'bad disc id')
      const { user } = await requireUser(req, env)
      if (req.method === 'GET') {
        const disc = await db.getDisc(user.id, id)
        return disc ? json({ disc }) : fail(404, 'no disc with that id')
      }
      if (req.method === 'PUT') {
        const body = await readJson(req, MAX_DISC_BODY)
        const disc = cleanDisc(id, body.disc)
        const saved = await db.putDisc(user.id, disc)
        if (!saved) fail(409, `you can keep up to ${MAX_DISCS} discs, delete one first`)
        return json({ disc: saved })
      }
      if (req.method === 'DELETE') {
        await db.deleteDisc(user.id, id)
        return new Response(null, { status: 204, headers })
      }
      fail(405, 'use GET, PUT or DELETE')
    }
    return fail(404, 'not found')
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status)
    console.error('accounts error', e)
    return json({ error: 'something went wrong' }, 500)
  }
}

// ---------------------------------------------------------------- storage (one Durable Object, SQLite)

export class Accounts extends DurableObject<Env> {
  private sql: SqlStorage

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pw TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
      CREATE TABLE IF NOT EXISTS discs (
        user_id TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, id));
      CREATE TABLE IF NOT EXISTS hits (key TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS hits_key ON hits(key, at);
    `)
  }

  private toUser = (r: Record<string, SqlStorageValue>): User => ({
    id: r.id as string,
    email: r.email as string,
    name: r.name as string,
    createdAt: r.created_at as number,
  })

  // --- rate limiting: a row per attempt, counted over a sliding window

  async underLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
    const since = Date.now() - windowMs
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM hits WHERE key = ? AND at > ?', key, since).one().n as number
    return n < limit
  }

  /** Records an attempt. False if the key was already at its limit. */
  async hit(key: string, limit: number, windowMs: number): Promise<boolean> {
    const now = Date.now()
    if (Math.random() < 0.02) this.sql.exec('DELETE FROM hits WHERE at < ?', now - 24 * 60 * 60_000) // tidy up now and then
    if (!(await this.underLimit(key, limit, windowMs))) return false
    this.sql.exec('INSERT INTO hits (key, at) VALUES (?, ?)', key, now)
    return true
  }

  async clearHits(key: string) {
    this.sql.exec('DELETE FROM hits WHERE key = ?', key)
  }

  // --- users and sessions

  async createUser(user: User, pw: string): Promise<boolean> {
    if (this.sql.exec('SELECT 1 FROM users WHERE email = ?', user.email).toArray().length) return false
    this.sql.exec('INSERT INTO users (id, email, name, pw, created_at) VALUES (?, ?, ?, ?, ?)', user.id, user.email, user.name, pw, user.createdAt)
    return true
  }

  async credentials(email: string): Promise<{ user: User; pw: string } | null> {
    const r = this.sql.exec('SELECT * FROM users WHERE email = ?', email).toArray()[0]
    return r ? { user: this.toUser(r), pw: r.pw as string } : null
  }

  async createSession(tokenHash: string, userId: string, expiresAt: number) {
    this.sql.exec('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?', userId, Date.now())
    this.sql.exec('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', tokenHash, userId, expiresAt)
  }

  async userForSession(tokenHash: string): Promise<User | null> {
    const r = this.sql
      .exec('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', tokenHash, Date.now())
      .toArray()[0]
    return r ? this.toUser(r) : null
  }

  async deleteSession(tokenHash: string) {
    this.sql.exec('DELETE FROM sessions WHERE token_hash = ?', tokenHash)
  }

  // --- discs (note data only)

  async listDiscs(userId: string): Promise<SavedDisc[]> {
    return this.sql
      .exec('SELECT data FROM discs WHERE user_id = ? ORDER BY created_at DESC', userId)
      .toArray()
      .map((r) => JSON.parse(r.data as string))
  }

  async getDisc(userId: string, id: string): Promise<SavedDisc | null> {
    const r = this.sql.exec('SELECT data FROM discs WHERE user_id = ? AND id = ?', userId, id).toArray()[0]
    return r ? JSON.parse(r.data as string) : null
  }

  /** Creates or replaces. Null when the user is at the disc limit. */
  async putDisc(userId: string, disc: SavedDisc): Promise<SavedDisc | null> {
    const old = this.sql.exec('SELECT created_at FROM discs WHERE user_id = ? AND id = ?', userId, disc.id).toArray()[0]
    if (old) disc.createdAt = old.created_at as number // keep the original date on updates
    else if ((this.sql.exec('SELECT COUNT(*) AS n FROM discs WHERE user_id = ?', userId).one().n as number) >= MAX_DISCS) return null
    this.sql.exec(
      'INSERT OR REPLACE INTO discs (user_id, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      userId,
      disc.id,
      JSON.stringify(disc),
      disc.createdAt,
      disc.updatedAt,
    )
    return disc
  }

  async deleteDisc(userId: string, id: string) {
    this.sql.exec('DELETE FROM discs WHERE user_id = ? AND id = ?', userId, id)
  }
}

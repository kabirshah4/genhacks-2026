// Murmur rooms: friends make one beat together, a part each.
//
//   POST /rooms          → { code }  (a fresh 4-letter room code)
//   GET  /rooms/:code    → WebSocket (Upgrade) into that room
//   /auth/* and /me/*    → accounts and saved discs (see accounts.ts)
//
// One Durable Object per room. Only note data travels (never audio): a whole part is a few KB.
// Every message is validated; rooms clean themselves up a day after the last activity.

import { DurableObject } from 'cloudflare:workers'
import { Accounts, handleAccounts } from './accounts'

export { Accounts }

export interface Env {
  ROOM: DurableObjectNamespace<Room>
  ACCOUNTS: DurableObjectNamespace<Accounts>
}

type Part = 'melody' | 'bass' | 'drums'
const PARTS: Part[] = ['melody', 'bass', 'drums']
const STYLES = ['lofi', 'trap', 'boombap'] as const
type Style = (typeof STYLES)[number]

type Member = { id: string; name: string; part: Part | null; color: number }
type RoomState = {
  code: string
  bpm: number
  style: Style
  members: Member[]
  parts: Partial<Record<Part, { by: string; data: unknown[]; at: number }>>
  turn: { id: string; part: Part; until: number } | null // who's recording right now
}

// Letters only, no look-alikes (I/O/L), so codes read out loud cleanly.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => ALPHABET[b % ALPHABET.length]).join('')
const CODE = /^[A-HJ-KM-NP-Z]{4}$/

const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin ?? '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization',
  'Access-Control-Max-Age': '600',
  Vary: 'Origin',
})

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const origin = req.headers.get('Origin')
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(origin) })

    const account = await handleAccounts(req, env, cors(origin))
    if (account) return account

    if (url.pathname === '/rooms' && req.method === 'POST') {
      // only POST makes a room; a code nobody created can't be joined
      for (let i = 0; i < 8; i++) {
        const code = newCode()
        if (await env.ROOM.getByName(code).create(code)) return Response.json({ code }, { headers: cors(origin) })
      }
      return new Response('could not find a free code', { status: 503, headers: cors(origin) })
    }

    const m = url.pathname.match(/^\/rooms\/([A-Za-z]{4})$/)
    if (m) {
      const code = m[1].toUpperCase()
      if (!CODE.test(code)) return new Response('bad room code', { status: 400, headers: cors(origin) })
      if (req.method !== 'GET' || req.headers.get('Upgrade') !== 'websocket') return new Response('expected a WebSocket', { status: 426, headers: cors(origin) })
      return env.ROOM.getByName(code).fetch(req)
    }
    return new Response('murmur rooms', { headers: cors(origin) })
  },
}

// ---------------------------------------------------------------- the room

const TURN_MS = 45_000 // a recording turn can't block the room forever
const IDLE_MS = 24 * 60 * 60 * 1000
const MAX_MSG = 64 * 1024
const MAX_EVENTS = 512

export class Room extends DurableObject<Env> {
  private state: RoomState | null = null

  /** null when nobody created this room (or it expired). */
  private async load(): Promise<RoomState | null> {
    this.state ??= (await this.ctx.storage.get<RoomState>('state')) ?? null
    return this.state
  }

  /** Called by POST /rooms. False if the code is already in use. */
  async create(code: string): Promise<boolean> {
    if (await this.load()) return false
    this.state = { code, bpm: 85, style: 'lofi', members: [], parts: {}, turn: null }
    await this.ctx.storage.put('state', this.state)
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS)
    return true
  }

  private async save() {
    await this.ctx.storage.put('state', this.state) // persist first…
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS)
    const msg = JSON.stringify({ t: 'state', state: this.state }) // …then tell everyone
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg)
      } catch {
        // socket already closing
      }
    }
  }

  async fetch(req: Request): Promise<Response> {
    const code = new URL(req.url).pathname.slice(-4).toUpperCase()
    const [client, server] = Object.values(new WebSocketPair())
    if (!(await this.load())) {
      // close with a reason the client can show (a plain 404 reaches the browser as an anonymous 1006)
      server.accept()
      server.close(1008, 'no room with that code')
      return new Response(null, { status: 101, webSocket: client })
    }
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ id: null, code })
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: ArrayBuffer | string) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG) return ws.close(1009, 'message too big')
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const att = ws.deserializeAttachment() as { id: string | null; code: string }
    const s = await this.load()
    if (!s) return ws.close(1008, 'no room with that code')
    const now = Date.now()
    if (s.turn && s.turn.until < now) s.turn = null // a stale turn (someone's tab died mid-take)

    if (msg.t === 'hello') {
      const id = typeof msg.id === 'string' ? msg.id.slice(0, 40) : crypto.randomUUID()
      const name = (typeof msg.name === 'string' ? msg.name : 'friend').trim().slice(0, 24) || 'friend'
      ws.serializeAttachment({ id, code: att.code })
      const existing = s.members.find((x) => x.id === id)
      if (existing) existing.name = name
      else if (s.members.length >= 8) return ws.close(1008, 'room is full')
      else s.members.push({ id, name, part: null, color: s.members.length })
      ws.send(JSON.stringify({ t: 'you', id }))
      return this.save()
    }

    const me = att.id ? s.members.find((x) => x.id === att.id) : undefined
    if (!me) return

    switch (msg.t) {
      case 'claim': {
        const part = msg.part === null ? null : PARTS.includes(msg.part as Part) ? (msg.part as Part) : undefined
        if (part === undefined) return
        if (part && s.members.some((x) => x.part === part && x.id !== me.id)) return // taken
        me.part = part
        break
      }
      case 'turn': {
        if (msg.on) {
          if (!me.part || (s.turn && s.turn.id !== me.id)) return // someone else is recording
          s.turn = { id: me.id, part: me.part, until: now + TURN_MS }
        } else if (s.turn?.id === me.id) s.turn = null
        break
      }
      case 'part': {
        const part = msg.part as Part
        if (!PARTS.includes(part) || me.part !== part || !Array.isArray(msg.data) || msg.data.length > MAX_EVENTS) return
        s.parts[part] = { by: me.id, data: msg.data, at: now }
        if (s.turn?.id === me.id) s.turn = null
        break
      }
      case 'clear': {
        const part = msg.part as Part
        if (!PARTS.includes(part) || me.part !== part) return
        delete s.parts[part]
        break
      }
      case 'style':
        if (!STYLES.includes(msg.style as Style)) return
        s.style = msg.style as Style
        break
      case 'bpm': {
        const bpm = Number(msg.bpm)
        if (!Number.isFinite(bpm)) return
        s.bpm = Math.round(Math.min(140, Math.max(60, bpm)))
        break
      }
      default:
        return
    }
    await this.save()
  }

  async webSocketClose(ws: WebSocket) {
    const att = ws.deserializeAttachment() as { id: string | null; code: string } | null
    if (!att?.id) return
    const s = await this.load()
    if (!s) return
    // still connected from another tab? keep them
    const stillHere = this.ctx.getWebSockets().some((o) => o !== ws && (o.deserializeAttachment() as { id: string | null })?.id === att.id)
    if (stillHere) return
    s.members = s.members.filter((x) => x.id !== att.id)
    if (s.turn?.id === att.id) s.turn = null
    await this.save()
  }

  async alarm() {
    if (this.ctx.getWebSockets().length) return this.ctx.storage.setAlarm(Date.now() + IDLE_MS)
    await this.ctx.storage.deleteAll() // nobody's been here for a day
    this.state = null
  }
}

// Client for Murmur rooms (server/: a Cloudflare Worker + one Durable Object per room).
// Keeps a WebSocket open, reconnects with backoff, and exposes the room state.

import { useEffect, useRef, useState } from 'react'
import type { StyleId } from '@/engine/styles.ts'
import type { DrumHit, Note } from '@/engine/types.ts'

export const ROOMS_URL = (import.meta.env.VITE_ROOMS_URL as string | undefined) ?? 'http://127.0.0.1:8787'

export type RoomPart = 'melody' | 'bass' | 'drums'
export type RoomMember = { id: string; name: string; part: RoomPart | null; color: number }
export type RoomState = {
  code: string
  bpm: number
  style: StyleId
  members: RoomMember[]
  parts: { melody?: { by: string; data: Note[]; at: number }; bass?: { by: string; data: Note[]; at: number }; drums?: { by: string; data: DrumHit[]; at: number } }
  turn: { id: string; part: RoomPart; until: number } | null
}

/** A stable id for this browser, so a refresh puts you back in your seat. */
export const myId = () => {
  let id = localStorage.getItem('murmur.me')
  if (!id) localStorage.setItem('murmur.me', (id = crypto.randomUUID()))
  return id
}

export async function createRoom(): Promise<string> {
  const r = await fetch(`${ROOMS_URL}/rooms`, { method: 'POST' })
  if (!r.ok) throw new Error('could not start a room')
  return ((await r.json()) as { code: string }).code
}

type Status = 'connecting' | 'live' | 'reconnecting' | 'closed'

export function useRoom(code: string | null, name: string) {
  const [state, setState] = useState<RoomState | null>(null)
  const [status, setStatus] = useState<Status>('connecting')
  const [error, setError] = useState<string | null>(null)
  const ws = useRef<WebSocket | null>(null)
  const nameRef = useRef(name)
  useEffect(() => {
    nameRef.current = name
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: 'hello', id: myId(), name }))
  }, [name])

  useEffect(() => {
    if (!code) return
    let stopped = false
    let tries = 0
    let timer = 0
    const connect = () => {
      setStatus(tries ? 'reconnecting' : 'connecting')
      const sock = new WebSocket(`${ROOMS_URL.replace(/^http/, 'ws')}/rooms/${code}`)
      ws.current = sock
      sock.onopen = () => {
        tries = 0
        setStatus('live')
        setError(null)
        sock.send(JSON.stringify({ t: 'hello', id: myId(), name: nameRef.current }))
      }
      sock.onmessage = (e) => {
        const msg = JSON.parse(e.data as string)
        if (msg.t === 'state') setState(msg.state as RoomState)
      }
      sock.onclose = (e) => {
        if (stopped) return
        if (e.code === 1008) {
          setStatus('closed')
          return setError(e.reason || 'could not join')
        }
        // back off: 0.5s, 1s, 2s … up to 8s
        timer = window.setTimeout(connect, Math.min(8000, 500 * 2 ** tries++))
        setStatus('reconnecting')
      }
    }
    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      ws.current?.close()
      ws.current = null
      setState(null)
    }
  }, [code])

  const send = (msg: Record<string, unknown>) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg))
  }
  return { state, status, error, send, me: myId() }
}

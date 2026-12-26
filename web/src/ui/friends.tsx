// 05 Friends: make one beat together. Everyone joins a room by link or 4-letter code,
// claims a part (tune, bass, drums) and records it over the others, one at a time.
// Only note data is shared; audio never leaves your device.

import { useEffect, useMemo, useRef, useState } from 'react'
import { encode } from 'uqr'
import { Band } from '@/audio/band.ts'
import { getSession } from '@/audio/shared.ts'
import { GRID_MARGIN } from '@/audio/recordTake.ts'
import { analyzeDrums, analyzePitched } from '@/engine/analyze.ts'
import { STYLES } from '@/engine/styles.ts'
import { saveDisc, uid, type Disc } from '@/store/library.ts'
import { BARS, discMusic } from '@/store/music.ts'
import { DrumGrid, Fader, Fig, Key, MicMeter, PianoRoll, cx } from './parts.tsx'
import { sampleHum, useRecorder } from './recording.ts'
import { createRoom, useRoom, type RoomPart, type RoomState } from './rooms.ts'

const PART_INFO: Record<RoomPart, { name: string; how: string }> = {
  melody: { name: 'tune', how: 'hum the tune' },
  bass: { name: 'bass', how: 'hum low and slow' },
  drums: { name: 'drums', how: 'beatbox: b kick, k snare, ts hat' },
}
const PART_ORDER: RoomPart[] = ['melody', 'bass', 'drums']
const COLORS = ['#ff5a1f', '#2d6a66', '#5b8bd9', '#d9658b', '#f0b65a', '#8f8b82', '#111111', '#6b4fd1']

const roomFromHash = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('room')?.toUpperCase() ?? null
const roomLink = (code: string) => `${location.origin}${location.pathname}#/friends?room=${code}`

/** The room's parts as a disc, so it plays (and saves) like any other. */
const roomDisc = (s: RoomState): Disc => ({
  id: `room_${s.code}`,
  title: `room ${s.code.toLowerCase()}`,
  style: s.style,
  bpm: s.bpm,
  seed: 0,
  melody: s.parts.melody?.data ?? [],
  bass: s.parts.bass?.data,
  drums: s.parts.drums?.data,
  playlists: [],
  createdAt: 0,
})

export function FriendsScreen() {
  const [code, setCode] = useState<string | null>(roomFromHash)
  const [name, setName] = useState(() => localStorage.getItem('murmur.name') ?? '')
  useEffect(() => {
    const on = () => setCode(roomFromHash())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  useEffect(() => {
    if (name) localStorage.setItem('murmur.name', name)
  }, [name])
  const go = (c: string | null) => {
    location.hash = c ? `/friends?room=${c}` : '/friends'
  }
  return code ? <RoomView code={code} name={name || 'friend'} onLeave={() => go(null)} /> : <Lobby name={name} setName={setName} go={go} />
}

// ---------------------------------------------------------------- lobby

function Lobby({ name, setName, go }: { name: string; setName: (v: string) => void; go: (c: string) => void }) {
  const [join, setJoin] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
      <section className="lg:col-span-7">
        <Fig n="10">friends · make one beat together</Fig>
        <p className="display mt-4 text-[64px] sm:text-[88px]">Your band, by voice.</p>
        <p className="mt-4 max-w-prose text-[15px] text-ink-2">
          Start a room and send the link. Everyone claims a part: one hums the tune, one hums the bass, one beatboxes the drums. You record one at a time over each other, and the HB-1 plays it as one beat. Only notes are shared: your
          audio stays on your device.
        </p>
      </section>
      <section className="space-y-6 border-t border-ink pt-5 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
        <label className="block">
          <span className="label">your name</span>
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 24))} placeholder="nickname" className="mt-2 min-h-12 w-full border border-ink bg-panel px-3 text-[15px]" />
        </label>
        <div>
          <Key
            signal
            onClick={async () => {
              setErr(null)
              try {
                go(await createRoom())
              } catch {
                setErr("couldn't reach the room server")
              }
            }}
          >
            start a room
          </Key>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const c = join.trim().toUpperCase()
            if (/^[A-Z]{4}$/.test(c)) go(c)
            else setErr('room codes are 4 letters')
          }}
        >
          <input value={join} onChange={(e) => setJoin(e.target.value.slice(0, 4))} placeholder="code" aria-label="Room code" className="display min-h-12 w-36 border border-ink bg-panel px-3 text-[28px] uppercase" />
          <Key>join</Key>
        </form>
        {err && (
          <p role="alert" className="label text-signal">
            {err}
          </p>
        )}
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- invite: QR + link

/** QR code as crisp SVG (encoded locally with uqr, MIT; nothing is sent anywhere). */
function QR({ text, size = 148 }: { text: string; size?: number }) {
  const { path, n } = useMemo(() => {
    const q = encode(text, { ecc: 'M', border: 0 })
    let d = ''
    q.data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)))
    return { path: d, n: q.size }
  }, [text])
  return (
    <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} width={size} height={size} shapeRendering="crispEdges" role="img" aria-label="QR code for the room link" className="bg-panel">
      <path d={path} fill="#111" />
    </svg>
  )
}

const isLocal = () => /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname)

function ShareRoom({ code, onDone, onLeave }: { code: string; onDone: (m: string) => void; onLeave: () => void }) {
  const link = roomLink(code)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      onDone('link copied')
    } catch {
      onDone(link) // clipboard blocked: show it so it can be copied by hand
    }
  }
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: `HB-1 room ${code}`, text: `Come make a beat with me. Room ${code}:`, url: link })
        return
      } catch {
        // cancelled: fall through to copy
      }
    }
    await copy()
  }
  return (
    <div className="flex items-start gap-4">
      <figure className="hidden flex-col items-center gap-1 sm:flex">
        <QR text={link} />
        <figcaption className="label">scan to join</figcaption>
      </figure>
      <div className="flex flex-col gap-2">
        <Key signal onClick={() => void share()}>
          share invite
        </Key>
        <Key onClick={() => void copy()}>copy link</Key>
        <Key onClick={onLeave}>leave</Key>
        {isLocal() && <p className="label max-w-44 text-ink-3">running locally: phones can't open this link until the site is online</p>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- a room

function RoomView({ code, name, onLeave }: { code: string; name: string; onLeave: () => void }) {
  const { state: s, status, error, send, me } = useRoom(code, name)
  const rec = useRecorder()
  const [msg, setMsg] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const band = useRef<Band | null>(null)
  const disc = useMemo(() => (s ? roomDisc(s) : null), [s])
  const music = useMemo(() => (disc ? discMusic(disc) : null), [disc])
  const meM = s?.members.find((m) => m.id === me)
  const nameOf = (id?: string) => s?.members.find((m) => m.id === id)?.name ?? 'someone'

  const stop = () => {
    band.current?.dispose()
    band.current = null
    setPlaying(false)
  }
  useEffect(() => () => stop(), [])
  const play = async () => {
    if (!disc || !music) return
    if (playing) return stop()
    await getSession()
    band.current?.dispose()
    const b = await Band.create(disc.style)
    band.current = b
    b.startLoop(music.parts, { bpm: disc.bpm, bars: BARS })
    setPlaying(true)
  }
  // a friend's new part (or tempo) lands while it plays
  useEffect(() => {
    if (music && disc) band.current?.update({ parts: music.parts, bpm: disc.bpm })
  }, [music, disc])

  const recordPart = async (part: RoomPart, sample = false) => {
    if (!s || !music || rec.busy) return
    setMsg(null)
    stop()
    send({ t: 'turn', on: true })
    const got = sample ? await sampleHum() : await rec.record({ bpm: s.bpm, style: s.style, backing: { parts: music.parts, kind: part === 'melody' ? 'hum' : part === 'bass' ? 'bass' : 'beatbox' } })
    const grid = { bpm: sample ? 90 : s.bpm, bars: BARS }
    if (got) {
      const data = part === 'drums' ? analyzeDrums(got.samples, got.sr, grid, GRID_MARGIN) : analyzePitched(got.samples, got.sr, grid, GRID_MARGIN)
      if (data.length) send({ t: 'part', part, data })
      else setMsg('nothing heard: try again a little louder')
    }
    send({ t: 'turn', on: false })
    rec.done()
  }

  const saveToCrate = async () => {
    if (!s || !disc) return
    await saveDisc({ ...disc, id: uid('disc'), createdAt: Date.now() })
    setMsg(`saved “${disc.title}” to your crate`)
  }

  if (error)
    return (
      <div className="space-y-4">
        <p role="alert" className="display text-[44px]">
          {error}
        </p>
        <Key onClick={onLeave}>back</Key>
      </div>
    )
  if (!s)
    return (
      <p className="label" aria-live="polite">
        {status === 'reconnecting' ? 'reconnecting…' : `joining room ${code}…`}
      </p>
    )

  const turnBy = s.turn ? nameOf(s.turn.id) : null
  return (
    <div className="space-y-8">
      {/* header: code, link, who's here */}
      <section className="flex flex-wrap items-end justify-between gap-6 border-b border-ink pb-5">
        <div>
          <Fig n="10">room · {status === 'live' ? 'live' : status}</Fig>
          <p className="display mt-2 text-[96px] leading-none tracking-[0.04em]">{s.code}</p>
        </div>
        <ShareRoom code={s.code} onDone={setMsg} onLeave={onLeave} />
        <ul className="flex w-full flex-wrap gap-2" aria-label="In the room">
          {s.members.map((m) => (
            <li key={m.id} className="flex min-h-10 items-center gap-2 border border-ink bg-panel px-3 text-[13px]">
              <span className="size-2.5 rounded-full" style={{ background: COLORS[m.color % COLORS.length] }} />
              {m.name}
              {m.id === me && <span className="label">you</span>}
              <span className="label">{m.part ? `· ${PART_INFO[m.part].name}` : '· no part'}</span>
            </li>
          ))}
        </ul>
      </section>

      <p role="status" className={cx('label', turnBy || rec.status ? 'text-signal' : 'text-ink-2')}>
        {rec.status ?? (s.turn ? `${turnBy} is recording the ${PART_INFO[s.turn.part].name}…` : (msg ?? rec.error ?? 'claim a part, then record it over the others'))}
      </p>
      {rec.busy && <MicMeter />}

      {/* the three parts */}
      <section className="grid gap-4 lg:grid-cols-3" aria-label="Parts">
        {PART_ORDER.map((part) => {
          const owner = s.members.find((m) => m.part === part)
          const mine = owner?.id === me
          const has = s.parts[part]
          const busy = !!s.turn && s.turn.id !== me
          return (
            <article key={part} className={cx('flex flex-col border bg-panel p-4', mine ? 'border-signal' : 'border-ink')}>
              <div className="flex items-baseline justify-between">
                <p className="display text-[34px]">{PART_INFO[part].name}</p>
                <p className="label">{owner ? (mine ? 'yours' : owner.name) : 'free'}</p>
              </div>
              <p className="label mt-1">{has ? `by ${nameOf(has.by)}` : PART_INFO[part].how}</p>
              <div className="mt-3 min-h-24">
                {music && part === 'drums' ? (
                  <DrumGrid hits={has ? music.parts.drums : []} grid={{ bpm: s.bpm, bars: BARS }} />
                ) : music ? (
                  <PianoRoll notes={has ? (part === 'melody' ? music.parts.melody : music.parts.bass) : []} grid={{ bpm: s.bpm, bars: BARS }} className="h-24" />
                ) : null}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {!owner && !meM?.part && <Key onClick={() => send({ t: 'claim', part })}>claim</Key>}
                {!owner && meM?.part && <Key onClick={() => send({ t: 'claim', part })}>switch here</Key>}
                {mine && (
                  <>
                    <Key signal onClick={() => void recordPart(part)} pressed={false}>
                      {busy ? 'wait…' : has ? '● re-record' : '● record'}
                    </Key>
                    {part === 'melody' && !rec.busy && <Key onClick={() => void recordPart(part, true)}>no mic? sample</Key>}
                    {has && <Key onClick={() => send({ t: 'clear', part })}>clear</Key>}
                    <Key onClick={() => send({ t: 'claim', part: null })}>release</Key>
                  </>
                )}
              </div>
            </article>
          )
        })}
      </section>

      {/* shared controls */}
      <section className="flex flex-wrap items-center gap-x-8 gap-y-4 border-t border-ink pt-5">
        <Key signal onClick={() => void play()}>
          {playing ? '■ stop' : '▶ play the beat'}
        </Key>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Style">
          {STYLES.map((st) => (
            <Key key={st.id} pressed={s.style === st.id} onClick={() => send({ t: 'style', style: st.id })}>
              {st.name}
            </Key>
          ))}
        </div>
        <div className="min-w-64 flex-1">
          <Fader horizontal label="bpm" value={s.bpm} min={60} max={140} defaultValue={85} onChange={(v) => send({ t: 'bpm', bpm: v })} />
        </div>
        <Key onClick={() => void saveToCrate()}>save to my crate</Key>
      </section>
      <p className="label">everyone hears it on their own device · style and tempo are shared</p>
    </div>
  )
}

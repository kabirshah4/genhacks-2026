import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import { AudioSession } from '@/audio/session.ts'
import { Band, type Mix } from '@/audio/band.ts'
import { STYLES, styleInfo, type StyleId } from '@/engine/styles.ts'
import type { LabelInfo } from '@/three/labels.ts'
import type { DeckDisc } from './Machine3D.tsx'
import { CoverEditor } from './CoverEditor.tsx'
import { setCover, useCovers } from './covers.ts'
import { SAMPLE_CHORDS, SAMPLE_CRATE, SAMPLE_GRID, SAMPLE_PLAYLISTS, SAMPLE_SONG, SAMPLE_TAKES, sampleBeat } from './demo.ts'
import { DiscArt, DrumGrid, Fader, Fig, Key, PianoRoll, SampleTag, Waveform, cx } from './parts.tsx'

const Machine3D = lazy(() => import('./Machine3D.tsx'))

const styleName = (id: StyleId) => STYLES.find((s) => s.id === id)!.name

// Label objects are cached so the same disc always gets the same object:
// textures are built from them, and rebuilding a texture per render would be wasteful.
const labelCache = new Map<string, LabelInfo>()
const label = (id: StyleId, title?: string, bpm = 85, keyName = SAMPLE_SONG.key.name, chords = SAMPLE_CHORDS): LabelInfo => {
  const name = title ?? styleName(id)
  const k = [id, name, bpm, keyName, chords].join('|')
  let v = labelCache.get(k)
  if (!v) labelCache.set(k, (v = { id, name, burned: true, keyName, chords, bpm }))
  return v
}

const hasWebGL = () => {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- 01 Player

const PER_PAGE = 4

/** Every disc in the crate, as the desk shows them (stable objects: textures are built from them). */
const CRATE_DISCS: DeckDisc[] = SAMPLE_CRATE.map((d) => ({ ...label(d.style, d.title, d.bpm, d.keyName, d.chords), uid: d.id }))
const short = (k: string) => k.replace('major', 'maj').replace('minor', 'min')

export function PlayerScreen() {
  const [webgl] = useState(hasWebGL)
  const [inserted, setInserted] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [bpm, setBpm] = useState(85)
  const [seed, setSeed] = useState(0)
  const [note, setNote] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  // faders
  const [speed, setSpeed] = useState(1)
  const [pitch, setPitch] = useState(0)
  const [swing, setSwing] = useState<number | null>(null) // null = the style's own swing
  const [mix, setMix] = useState<Mix>({ drums: 0.8, bass: 0.8, keys: 0.8, lead: 0.8 })
  const [tone, setTone] = useState(1)
  const [space, setSpace] = useState(0.4)
  const settings = useRef({ bpm: 85, speed: 1, pitch: 0, swing: null as number | null, mix, tone, space, seed: 0 })
  const pages = Math.ceil(CRATE_DISCS.length / PER_PAGE)
  const covers = useCovers()
  const discs = useMemo(() => CRATE_DISCS.map((d) => (covers[d.uid] ? { ...d, art: covers[d.uid] } : d)), [covers])
  const pageDiscs = discs.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE)
  const disc = discs.find((d) => d.uid === inserted) ?? null

  // ----- audio: plays the sample tune's beat in the disc's style (your own hums arrive in Phase 3)
  const session = useRef<AudioSession | null>(null)
  const band = useRef<Band | null>(null)
  const ensureAudio = async () => (session.current ??= await AudioSession.create())
  const stop = () => {
    band.current?.dispose()
    band.current = null
    setPlaying(false)
  }
  const play = async (style: StyleId) => {
    const a = await ensureAudio()
    band.current?.dispose()
    const b = await Band.create(style)
    band.current = b
    const c = settings.current
    b.setMix(c.mix)
    b.setTone(c.tone)
    b.setSpace(c.space)
    void a
    starts.current++
    b.startLoop(partsFor(style, c.seed), { bpm: c.bpm * c.speed, bars: 4 }, optsFor(c))
    setPlaying(true)
  }
  useEffect(() => () => stop(), []) // leaving the tab stops the music

  // dev-only test hook: is the transport running, at what tempo, and how many times did we (re)start?
  const starts = useRef(0)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { __player: object }).__player = {
      state: () => Tone.getTransport().state,
      bpm: () => Math.round(Tone.getTransport().bpm.value * 10) / 10,
      starts: () => starts.current,
    }
  }, [])

  // tape speed: faster and higher together, like a real deck
  const optsFor = (c: { speed: number; pitch: number; swing: number | null }) => {
    const tapeShift = 12 * Math.log2(c.speed)
    return { transpose: c.pitch + tapeShift, drumShift: tapeShift, swing: c.swing ?? undefined }
  }
  const partsFor = (style: StyleId, seed: number) => {
    const beat = sampleBeat(style, seed)
    return { drums: beat.drums, bass: beat.bass, melody: SAMPLE_SONG.melody, chords: beat.chords }
  }

  // re-start at the new tempo / groove while playing (debounced for knob turns)
  useEffect(() => {
    settings.current = { bpm, speed, pitch, swing, mix, tone, space, seed }
  })
  // live controls: no restart needed
  useEffect(() => band.current?.setMix(mix), [mix])
  useEffect(() => band.current?.setTone(tone), [tone])
  useEffect(() => band.current?.setSpace(space), [space])
  // timing, pitch and groove change while it plays: the tempo glides, the rest lands on the next note
  useEffect(() => band.current?.update({ bpm: bpm * speed, opts: optsFor({ speed, pitch, swing }) }), [bpm, speed, pitch, swing])
  useEffect(() => {
    if (disc) band.current?.update({ parts: partsFor(disc.id, seed) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed])

  const onInsert = (uid: string) => {
    stop()
    setInserted(uid)
    const d = CRATE_DISCS.find((x) => x.uid === uid)
    if (d) {
      setBpm(d.bpm) // each disc remembers its tempo
      settings.current.bpm = d.bpm
    }
    setNote(null)
    void ensureAudio() // unlock audio during the gesture; playback starts when the disc lands
  }
  const onSeated = (uid: string) => {
    const d = CRATE_DISCS.find((x) => x.uid === uid)
    if (d) void play(d.id)
  }
  const onEject = () => {
    stop()
    // the disc goes home: show the page it lives on
    const i = CRATE_DISCS.findIndex((d) => d.uid === inserted)
    if (i >= 0) setPage(Math.floor(i / PER_PAGE))
    setInserted(null)
  }
  const onTogglePlay = () => {
    if (!disc) return setNote('drop a disc in first')
    if (playing) stop()
    else void play(disc.id)
  }
  const onShuffle = () => {
    if (disc?.id === 'trap') return setNote('trap uses one fixed groove')
    setSeed((x) => x + 1)
  }
  const onBpm = (v: number) => setBpm(v)

  // Keyboard: 1–4 put that slot's disc in, Space plays/pauses, E ejects, ←/→ turn the page.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keys.current = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, button, [contenteditable]')) return
      const n = Number(e.key)
      if (n >= 1 && n <= pageDiscs.length) onInsert(pageDiscs[n - 1].uid)
      else if (e.key === ' ') {
        e.preventDefault()
        onTogglePlay()
      } else if (e.key === 'e' || e.key === 'E') onEject()
      else if (e.key === 'ArrowRight') setPage((x) => Math.min(pages - 1, x + 1))
      else if (e.key === 'ArrowLeft') setPage((x) => Math.max(0, x - 1))
    }
  })
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  const lcd: [string, string] = disc
    ? playing
      ? [disc.name.toUpperCase().slice(0, 12), `${styleName(disc.id).toUpperCase()} ${String(bpm).padStart(3, '0')}`]
      : ['READY', disc.name.toUpperCase().slice(0, 14)]
    : [note === 'rec' ? 'REC SOON' : 'NO DISC', note === 'rec' ? 'RECORDING: PHASE 3' : 'DROP A CD IN']

  return (
    <div className="grid gap-x-6 lg:grid-cols-12">
      <section className="relative lg:col-span-9" aria-label="The machine and your discs">
        <Fig n="02" className="absolute left-0 top-3 z-[1]">
          hb-1 · disc as reel
        </Fig>
        <div className="h-[760px] sm:h-[clamp(520px,48vw,700px)]">
          {webgl ? (
            <Suspense fallback={<div className="label grid h-full place-items-center">loading machine…</div>}>
              <Machine3D
                discs={discs}
                inserted={inserted}
                page={page}
                perPage={PER_PAGE}
                playing={playing}
                bpm={bpm}
                lcd={lcd}
                onInsert={onInsert}
                onSeated={onSeated}
                onEject={onEject}
                onTogglePlay={onTogglePlay}
                onShuffle={onShuffle}
                onRecord={() => setNote('rec')}
                onBpm={onBpm}
              />
            </Suspense>
          ) : (
            <div className="flex h-full flex-wrap items-center justify-center gap-6">
              {discs.map((d) => (
                <button key={d.uid} onClick={() => (inserted === d.uid ? onTogglePlay() : (onInsert(d.uid), onSeated(d.uid)))} aria-label={`Play ${d.name}`}>
                  <DiscArt info={d} size={130} />
                </button>
              ))}
            </div>
          )}
        </div>
        {/* crate pages */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2" role="group" aria-label="Crate pages">
            <Key label="Previous page" onClick={() => setPage((x) => Math.max(0, x - 1))}>
              ‹
            </Key>
            <span className="label min-w-24 text-center tabular-nums" aria-live="polite">
              page {String(page + 1).padStart(2, '0')} / {String(pages).padStart(2, '0')}
            </span>
            <Key label="Next page" onClick={() => setPage((x) => Math.min(pages - 1, x + 1))}>
              ›
            </Key>
          </div>
          <p className="label">drag a disc onto the machine · 1–4 insert · space play · e eject · ← → pages</p>
        </div>
        {/* screen readers: the same discs as a list */}
        <ul className="sr-only" aria-label={`Crate, page ${page + 1} of ${pages}`}>
          {pageDiscs.map((d, i) => (
            <li key={d.uid}>
              <button onClick={() => (inserted === d.uid ? onEject() : onInsert(d.uid))} aria-pressed={inserted === d.uid}>
                {i + 1}. {d.name}, {styleName(d.id)}, {d.bpm} BPM
              </button>
            </li>
          ))}
        </ul>
      </section>

      <aside className="border-t border-ink pt-4 lg:col-span-3 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-3">
        <Fig n="03">{disc ? `now: ${disc.name}` : 'spec'}</Fig>
        <div className="mt-4 flex items-end gap-2">
          <span className="display text-[108px] tabular-nums">{String(bpm).padStart(3, '0')}</span>
          <span className="label mb-3">bpm</span>
        </div>
        <div className="display mt-3 text-[52px]">{short(disc?.keyName ?? SAMPLE_SONG.key.name)}</div>
        <p className="mt-2 text-[15px]">{disc?.chords ?? SAMPLE_CHORDS}</p>
        <p className="label mt-1">{disc ? styleName(disc.id) : 'no disc in'}</p>

        <Fig n="04" className="mt-8">
          transport
        </Fig>
        <div className="mt-3 grid grid-cols-4 gap-1 border-y border-ink py-4">
          <Fader label="bpm" value={bpm} min={60} max={140} defaultValue={disc?.bpm ?? 85} onChange={setBpm} format={(v) => String(v).padStart(3, '0')} />
          <Fader label="speed" value={speed} min={0.5} max={1.5} step={0.01} defaultValue={1} onChange={setSpeed} format={(v) => `${v.toFixed(2)}×`} />
          <Fader label="pitch" value={pitch} min={-12} max={12} defaultValue={0} onChange={setPitch} format={(v) => (v > 0 ? `+${v}` : String(v))} />
          <Fader
            label="swing"
            value={Math.round((swing ?? (disc ? styleInfo(disc.id).swing : 0)) * 100)}
            min={0}
            max={50}
            defaultValue={Math.round((disc ? styleInfo(disc.id).swing : 0) * 100)}
            onChange={(v) => setSwing(v / 100)}
            format={(v) => `${v}%`}
          />
        </div>

        <Fig n="05" className="mt-6">
          mix
        </Fig>
        <div className="mt-3 grid grid-cols-4 gap-1 border-y border-ink py-4">
          {(
            [
              ['drums', 'drums'],
              ['bass', 'bass'],
              ['keys', 'keys'],
              ['lead', 'tune'],
            ] as const
          ).map(([k, name]) => (
            <Fader key={k} label={name} value={Math.round(mix[k] * 100)} min={0} max={100} defaultValue={80} onChange={(v) => setMix((m) => ({ ...m, [k]: v / 100 }))} format={(v) => String(v)} />
          ))}
        </div>
        <div className="mt-4 space-y-1">
          <Fader horizontal label="tone" value={Math.round(tone * 100)} min={0} max={100} defaultValue={100} onChange={(v) => setTone(v / 100)} format={(v) => String(v)} />
          <Fader horizontal label="space" value={Math.round(space * 100)} min={0} max={100} defaultValue={40} onChange={(v) => setSpace(v / 100)} format={(v) => String(v)} />
        </div>

      </aside>
    </div>
  )
}

// ---------------------------------------------------------------- 02 Crate

export function CrateScreen() {
  const [list, setList] = useState<string>('all')
  const [editing, setEditing] = useState<string | null>(null)
  const covers = useCovers()
  const all = CRATE_DISCS.map((d) => (covers[d.uid] ? { ...d, art: covers[d.uid] } : d))
  const discs = list === 'all' ? all : all.filter((d) => SAMPLE_CRATE.find((c) => c.id === d.uid)!.playlists.includes(list))
  const current = all.find((d) => d.uid === editing)
  return (
    <div className="space-y-10">
      <div className="grid gap-x-6 lg:grid-cols-12">
        <nav aria-label="Playlists" className="lg:col-span-3">
          <Fig n="05">playlists</Fig>
          <ul className="mt-3 flex gap-2 overflow-x-auto border-ink pb-2 lg:block lg:border-t lg:pb-0">
            {['all', ...SAMPLE_PLAYLISTS].map((p) => {
              const count = p === 'all' ? SAMPLE_CRATE.length : SAMPLE_CRATE.filter((d) => d.playlists.includes(p)).length
              const on = list === p
              return (
                <li key={p} className="shrink-0">
                  <button
                    onClick={() => setList(p)}
                    aria-pressed={on}
                    className={cx(
                      'key flex min-h-12 w-full items-center justify-between gap-6 border border-ink px-3 text-left uppercase tracking-[0.1em] lg:border-0 lg:border-b',
                      on ? 'bg-ink text-ground' : 'hover:bg-panel',
                    )}
                  >
                    <span className="text-[12px]">{p === 'all' ? 'all discs' : p}</span>
                    <span className="text-[12px] tabular-nums">{count}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <Key className="mt-3 hidden lg:inline-flex">+ new playlist</Key>
        </nav>

        <section className="mt-6 lg:col-span-9 lg:mt-0" aria-label="Discs">
          <div className="flex items-center justify-between">
            <Fig n="06">
              crate · {discs.length} discs · tap one to design its cover
            </Fig>
            <SampleTag />
          </div>
          <div className="mt-5 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 xl:grid-cols-4">
            {discs.map((d) => (
              <button key={d.uid} onClick={() => setEditing(d.uid)} className="key group text-left" aria-label={`Design the cover for ${d.name}`} aria-pressed={editing === d.uid}>
                <div className="relative transition-transform duration-200 ease-out group-hover:-translate-y-0.5">
                  <DiscArt info={d} size="fill" className="w-full max-w-[168px]" />
                  <span className="label absolute bottom-1 right-1 border border-ink bg-panel px-1.5 py-0.5 text-ink opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">✎ cover</span>
                </div>
                <p className="mt-3 text-[14px]">{d.name}</p>
                <p className="label">
                  {styleName(d.id)} · {d.bpm} · {d.keyName}
                  {d.art ? ' · custom' : ''}
                </p>
              </button>
            ))}
          </div>
        </section>
      </div>

      {current && (
        <CoverEditor
          key={current.uid}
          info={current}
          initial={covers[current.uid] ?? null}
          onSave={(url) => {
            setCover(current.uid, url)
            setEditing(null)
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------- 03 Recordings

export function RecordingsScreen() {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Fig n="07">your audio · raw takes, kept on this device</Fig>
        <div className="flex flex-wrap gap-2">
          <Key signal>● record</Key>
          <Key>import file</Key>
          <Key>filter: all</Key>
        </div>
      </div>
      <div className="mt-2 flex justify-end">
        <SampleTag />
      </div>
      <ul className="mt-3 border-t border-ink">
        {SAMPLE_TAKES.map((t) => (
          <li key={t.id} className="grid items-center gap-x-5 gap-y-2 border-b border-ink py-3 md:grid-cols-[44px_200px_1fr_150px_auto]">
            <Key label={`Play ${t.title}`} className="!size-11 !rounded-full !px-0">
              ▶
            </Key>
            <div>
              <p className="text-[14px]">{t.title}</p>
              <p className="label">
                {t.kind} · 0:{String(t.seconds).padStart(2, '0')} · {t.when}
              </p>
            </div>
            <Waveform seed={t.seed} />
            <p className="label">{t.summary}</p>
            <div className="flex flex-wrap gap-2">
              <Key>{t.kind === 'hum' ? 'burn → disc' : t.kind === 'beatbox' ? 'use as drums' : 'use as bass'}</Key>
              <Key>rename</Key>
              <Key label={`Delete ${t.title}`}>✕</Key>
            </div>
          </li>
        ))}
      </ul>
      <p className="label mt-4">every take is saved · nothing leaves your device unless you export it</p>
    </div>
  )
}

// ---------------------------------------------------------------- 04 Studio

export function StudioScreen() {
  const [style, setStyle] = useState<StyleId>('lofi')
  const beat = sampleBeat(style)
  const rows: { name: string; sub: string; body: React.ReactNode; actions: string[] }[] = [
    { name: 'tune', sub: 'your hum', body: <PianoRoll notes={SAMPLE_SONG.melody} grid={SAMPLE_GRID} className="h-24" />, actions: ['mute', 're-hum'] },
    { name: 'drums', sub: 'real drummers', body: <DrumGrid hits={beat.drums} grid={SAMPLE_GRID} />, actions: ['mute', 'beatbox'] },
    { name: 'bass', sub: 'follows chords', body: <PianoRoll notes={beat.bass} grid={SAMPLE_GRID} className="h-20" />, actions: ['mute', 'hum bass'] },
    { name: 'chords', sub: 'from your tune', body: <p className="display text-[44px] normal-case">{SAMPLE_SONG.chords.map((c) => c.name).join(' · ')}</p>, actions: ['mute'] },
  ]
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Fig n="08">studio · editing: night bus</Fig>
        <div className="flex flex-wrap gap-2">
          {STYLES.map((s) => (
            <Key key={s.id} pressed={style === s.id} onClick={() => setStyle(s.id)}>
              {s.name}
            </Key>
          ))}
          <Key>new groove</Key>
          <Key>export wav</Key>
          <Key>export midi</Key>
          <Key signal>produce (ai)</Key>
        </div>
      </div>
      <div className="mt-4 border-t border-ink">
        {rows.map((r) => (
          <div key={r.name} className="grid items-center gap-x-6 gap-y-3 border-b border-ink py-4 md:grid-cols-[140px_1fr_auto]">
            <div>
              <p className="display text-[28px]">{r.name}</p>
              <p className="label">{r.sub}</p>
            </div>
            <div className="min-w-0">{r.body}</div>
            <div className="flex gap-2">
              {r.actions.map((a) => (
                <Key key={a}>{a}</Key>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap gap-x-14 gap-y-4">
        {[
          ['tempo', '085'],
          ['key', SAMPLE_SONG.key.name.replace('major', 'maj').replace('minor', 'min')],
          ['style', styleName(style)],
        ].map(([k, v]) => (
          <div key={k}>
            <p className="label">{k}</p>
            <p className="display text-[72px]">{v}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Settings

export function SettingsScreen() {
  return (
    <div className="max-w-[720px]">
      <Fig n="09">settings</Fig>
      <dl className="mt-4 border-t border-ink">
        {[
          ['microphone', 'default input · tap to change'],
          ['latency', 'auto · 15 ms · calibrate'],
          ['storage', 'everything stays in this browser'],
        ].map(([k, v]) => (
          <div key={k} className="grid min-h-14 grid-cols-[160px_1fr] items-center border-b border-ink">
            <dt className="label">{k}</dt>
            <dd className="text-[14px]">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 text-[13px] leading-relaxed text-ink-2">
        Drum grooves learned from real drummers in the Groove MIDI Dataset (Google Magenta, CC BY 4.0). Drum, 808 and piano samples are public domain (Stargate sample pack, VCSL).
      </p>
    </div>
  )
}

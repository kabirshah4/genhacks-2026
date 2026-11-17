import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import { Band, type Mix } from '@/audio/band.ts'
import { getSession } from '@/audio/shared.ts'
import { GRID_MARGIN } from '@/audio/recordTake.ts'
import { fileSamples, sampleHum, useRecorder, type RecKind } from './recording.ts'
import { STYLES, bpmFor, styleInfo, type StyleId } from '@/engine/styles.ts'
import { burnHum, burnNotes, hearHum, heardFrom, keepBass, keepBeatbox, type HeardHum } from '@/store/burn.ts'
import { TRASH_DAYS, createPlaylist, deleteDisc, purgeDisc, restoreDisc, getLibrary, deletePlaylist, deleteTake, setCurrent, takeAudio, togglePlaylist, updateDisc, updateTake, useLibrary, type Disc, type Take } from '@/store/library.ts'
import { BARS, deckDisc, discLength, discMusic, madeOn, styleName } from '@/store/music.ts'
import { download, partsToMidi } from '@/store/midi.ts'
import { CoverEditor } from './CoverEditor.tsx'
import { GenrePicker } from './GenrePicker.tsx'
import { DiscArt, DrumGrid, Fader, Fig, Key, MicMeter, PianoRoll, Waveform, cx } from './parts.tsx'

const Machine3D = lazy(() => import('./Machine3D.tsx'))

const hasWebGL = () => {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}
const short = (k: string) => k.replace('major', 'maj').replace('minor', 'min')
const pad3 = (n: number) => String(n).padStart(3, '0')

// ---------------------------------------------------------------- 01 Player

const PER_PAGE = 4

export function PlayerScreen() {
  const lib = useLibrary()
  const [webgl] = useState(hasWebGL)
  const [inserted, setInserted] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [bpm, setBpm] = useState(85)
  const [note, setNote] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [pitch, setPitch] = useState(0)
  const [swing, setSwing] = useState<number | null>(null)
  const [mix, setMix] = useState<Mix>({ drums: 0.8, bass: 0.8, keys: 0.8, lead: 0.8 })
  const [tone, setTone] = useState(1)
  const [space, setSpace] = useState(0.4)
  const [heard, setHeard] = useState<HeardHum | null>(null) // a hum waiting for its genre
  const rec = useRecorder()

  const discs = lib.discs
  const deck = useMemo(() => discs.map(deckDisc), [discs])
  const pages = Math.max(1, Math.ceil(discs.length / PER_PAGE))
  const pageNow = Math.min(page, pages - 1)
  const pageDiscs = deck.slice(pageNow * PER_PAGE, pageNow * PER_PAGE + PER_PAGE)
  const disc = discs.find((d) => d.id === inserted) ?? null
  const music = useMemo(() => (disc ? discMusic(disc) : null), [disc])

  // ----- audio
  const band = useRef<Band | null>(null)
  const settings = useRef({ bpm, speed, pitch, swing, mix, tone, space })
  useEffect(() => {
    settings.current = { bpm, speed, pitch, swing, mix, tone, space }
  })
  const optsFor = (c: { speed: number; pitch: number; swing: number | null }) => {
    const tapeShift = 12 * Math.log2(c.speed) // tape speed: faster and higher together
    return { transpose: c.pitch + tapeShift, drumShift: tapeShift, swing: c.swing ?? undefined }
  }
  const stop = () => {
    band.current?.dispose()
    band.current = null
    setPlaying(false)
  }
  const starts = useRef(0)
  const play = async (d: Disc) => {
    await getSession()
    band.current?.dispose()
    const b = await Band.create(d.style)
    band.current = b
    const c = settings.current
    b.setMix(c.mix)
    b.setTone(c.tone)
    b.setSpace(c.space)
    starts.current++
    b.startLoop(discMusic(d).parts, { bpm: c.bpm * c.speed, bars: BARS }, optsFor(c), {}, true)
    setPlaying(true)
  }
  useEffect(() => () => stop(), []) // leaving the tab stops the music
  useEffect(() => band.current?.setMix(mix), [mix])
  useEffect(() => band.current?.setTone(tone), [tone])
  useEffect(() => band.current?.setSpace(space), [space])
  useEffect(() => band.current?.update({ bpm: bpm * speed, opts: optsFor({ speed, pitch, swing }) }), [bpm, speed, pitch, swing])
  // the disc itself changed (e.g. new groove): swap the parts on the next step
  useEffect(() => {
    if (disc) band.current?.update({ parts: discMusic(disc).parts })
  }, [disc])

  // dev-only test hook
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { __player: object }).__player = {
      state: () => Tone.getTransport().state,
      bpm: () => Math.round(Tone.getTransport().bpm.value * 10) / 10,
      starts: () => starts.current,
    }
  }, [])

  // ----- machine actions
  const onInsert = (uid: string) => {
    if (rec.busy) return
    stop()
    setInserted(uid)
    setCurrent(uid)
    const d = getLibrary().discs.find((x) => x.id === uid) // live list: may be a disc burned a moment ago
    if (d) {
      setBpm(d.bpm)
      settings.current.bpm = d.bpm
    }
    setNote(null)
    void getSession() // unlock audio during the gesture; playback starts when the disc lands
  }
  const onSeated = (uid: string) => {
    const d = getLibrary().discs.find((x) => x.id === uid)
    if (d) void play(d)
  }
  const onEject = () => {
    stop()
    const i = discs.findIndex((d) => d.id === inserted)
    if (i >= 0) setPage(Math.floor(i / PER_PAGE))
    setInserted(null)
  }
  const onTogglePlay = () => {
    if (!disc) return setNote('drop a disc in first')
    if (playing) stop()
    else void play(disc)
  }
  // hover a disc + Delete: remove it, with a few seconds to undo
  const [removed, setRemoved] = useState<Disc | null>(null)
  const undoTimer = useRef(0)
  const onDelete = (uid: string) => {
    const d = getLibrary().discs.find((x) => x.id === uid)
    if (!d) return
    if (inserted === uid) onEject()
    void deleteDisc(uid)
    setRemoved(d)
    clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => setRemoved(null), 6000)
  }
  const undoDelete = () => {
    if (removed) void restoreDisc(removed.id)
    clearTimeout(undoTimer.current)
    setRemoved(null)
  }
  const onShuffle = () => {
    if (!disc) return
    if (styleInfo(disc.style).groove === 'fixed') return setNote(`${styleName(disc.style).toLowerCase()} uses one fixed groove`)
    void updateDisc(disc.id, { seed: disc.seed + 1 })
  }

  /** A hum is heard, then you pick its genre (GenrePicker), then it becomes a disc. */
  const hear = async (got: { samples: Float32Array; sr: number } | null, tempo: number) => {
    if (!got) return rec.done()
    const h = await hearHum(got.samples, got.sr, GRID_MARGIN, { bpm: tempo })
    rec.done()
    if (!h) return setNote('nothing heard')
    setHeard(h)
  }
  /** The new disc lands in the tray, drops into the HB-1 and plays. */
  const burnAndPlay = async (style: StyleId, tempo: number) => {
    if (!heard) return
    setHeard(null)
    const made = await burnNotes(heard.melody, { bpm: tempo, style, title: heard.title, takeId: heard.takeId, seed: heard.seed })
    setPage(0)
    setInserted(null)
    setTimeout(() => onInsert(made.id), 400) // let the new disc land in the tray first
  }
  const onRecord = async () => {
    if (rec.busy) return
    stop()
    const tempo = bpm
    const got = await rec.record({ bpm: tempo, style: disc?.style ?? 'lofi', backing: music ? { parts: music.parts, kind: 'hum' } : null })
    await hear(got, tempo)
  }
  const onSample = async () => {
    stop()
    await hear(await sampleHum(), 90) // the bundled hum was sung at 90 BPM
  }

  // keyboard: 1–4 insert, Space play/pause, R record, E eject, ←/→ pages
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keys.current = (e: KeyboardEvent) => {
      if (heard) return // the genre picker has the keyboard
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, button, [contenteditable], [role=slider]')) return
      const n = Number(e.key)
      if (n >= 1 && n <= pageDiscs.length) onInsert(pageDiscs[n - 1].uid)
      else if (e.key === ' ') {
        e.preventDefault()
        onTogglePlay()
      } else if (e.key === 'r' || e.key === 'R') void onRecord()
      else if (e.key === 'e' || e.key === 'E') onEject()
      else if (e.key === 'ArrowRight') setPage(Math.min(pages - 1, pageNow + 1))
      else if (e.key === 'ArrowLeft') setPage(Math.max(0, pageNow - 1))
    }
  })
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  const lcd: [string, string] = heard
    ? ['HUM HEARD', 'PICK A GENRE']
    : rec.phase
    ? rec.phase.kind === 'countin'
      ? ['REC', `COUNT IN · ${rec.phase.beat}`]
      : rec.phase.kind === 'recording'
        ? ['● REC', `BAR ${rec.phase.bar}/${BARS} · HUM`]
        : ['BURNING', 'LISTENING…']
    : disc
      ? playing
        ? [disc.title.toUpperCase().slice(0, 12), `${styleName(disc.style).toUpperCase()} ${pad3(bpm)}`]
        : ['READY', disc.title.toUpperCase().slice(0, 14)]
      : note
        ? ['HB-1', note.toUpperCase().slice(0, 18)]
        : ['NO DISC', 'DROP A CD · R TO HUM']

  if (!lib.ready) return <p className="label">loading your crate…</p>

  return (
    <div className="grid gap-x-6 lg:grid-cols-12">
      {removed && <UndoToast text={`moved “${removed.title}” to recently deleted`} onUndo={undoDelete} />}
      <section className="relative lg:col-span-9" aria-label="The machine and your discs">
        <Fig n="02" className="absolute left-0 top-3 z-[1]">
          hb-1 · disc as reel
        </Fig>
        <div className="h-[760px] sm:h-[clamp(520px,48vw,700px)]">
          {webgl ? (
            <Suspense fallback={<div className="label grid h-full place-items-center">loading machine…</div>}>
              <Machine3D
                discs={deck}
                inserted={inserted}
                page={pageNow}
                perPage={PER_PAGE}
                playing={playing}
                bpm={bpm}
                lcd={lcd}
                onInsert={onInsert}
                onSeated={onSeated}
                onEject={onEject}
                onTogglePlay={onTogglePlay}
                onShuffle={onShuffle}
                onRecord={() => void onRecord()}
                onBpm={setBpm}
                onDelete={onDelete}
              />
            </Suspense>
          ) : (
            <div className="flex h-full flex-wrap items-center justify-center gap-6">
              {pageDiscs.map((d) => (
                <button key={d.uid} onClick={() => (inserted === d.uid ? onTogglePlay() : (onInsert(d.uid), onSeated(d.uid)))} aria-label={`Play ${d.name}`}>
                  <DiscArt info={d} size={130} />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2" role="group" aria-label="Crate pages">
            <Key label="Previous page" onClick={() => setPage(Math.max(0, pageNow - 1))}>
              ‹
            </Key>
            <span className="label min-w-24 text-center tabular-nums" aria-live="polite">
              page {String(pageNow + 1).padStart(2, '0')} / {String(pages).padStart(2, '0')}
            </span>
            <Key label="Next page" onClick={() => setPage(Math.min(pages - 1, pageNow + 1))}>
              ›
            </Key>
          </div>
          <p className="label">drag a disc onto the machine · r hum · 1–4 insert · space play · e eject · ← → pages</p>
        </div>
        <ul className="sr-only" aria-label={`Crate, page ${pageNow + 1} of ${pages}`}>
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
        <Fig n="03">{disc ? `now: ${disc.title}` : 'spec'}</Fig>
        <div className="mt-4 flex items-end gap-2">
          <span className="display text-[108px] tabular-nums">{pad3(bpm)}</span>
          <span className="label mb-3">bpm</span>
        </div>
        <div className="display mt-3 text-[52px]">{music ? short(music.key.name) : '—'}</div>
        <p className="mt-2 text-[15px] normal-case">{music?.chords ?? 'drop a disc in, or hum a new one'}</p>
        <p className="label mt-1">{disc ? styleName(disc.style) : 'no disc in'}</p>

        <div className="mt-5 flex flex-wrap gap-2">
          <Key signal onClick={() => void onRecord()} tip="Count in, then hum for 4 bars (R)">
            {rec.status ?? '● hum a new disc'}
          </Key>
          {!rec.busy && (
            <Key onClick={() => void onSample()} tip="Use a hum we recorded for you">
              no mic? sample hum
            </Key>
          )}
        </div>
        {rec.busy && <MicMeter className="mt-3" />}
        <p role="status" className={cx('label mt-2', rec.error ? 'text-signal' : 'text-ink')}>
          {rec.error ?? (note === 'nothing heard' ? 'nothing heard: hum a little louder, closer to the mic' : '')}
        </p>

        <Fig n="04" className="mt-8">
          transport
        </Fig>
        <div className="mt-3 grid grid-cols-4 gap-1 border-y border-ink py-4">
          <Fader label="bpm" value={bpm} min={60} max={140} defaultValue={disc?.bpm ?? 85} onChange={setBpm} format={pad3} />
          <Fader label="speed" value={speed} min={0.5} max={1.5} step={0.01} defaultValue={1} onChange={setSpeed} format={(v) => `${v.toFixed(2)}×`} />
          <Fader label="pitch" value={pitch} min={-12} max={12} defaultValue={0} onChange={setPitch} format={(v) => (v > 0 ? `+${v}` : String(v))} />
          <Fader
            label="swing"
            value={Math.round((swing ?? (disc ? styleInfo(disc.style).swing : 0)) * 100)}
            min={0}
            max={50}
            defaultValue={Math.round((disc ? styleInfo(disc.style).swing : 0) * 100)}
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
            <Fader key={k} label={name} value={Math.round(mix[k] * 100)} min={0} max={100} defaultValue={80} onChange={(v) => setMix((m) => ({ ...m, [k]: v / 100 }))} />
          ))}
        </div>
        <div className="mt-4 space-y-1">
          <Fader horizontal label="tone" value={Math.round(tone * 100)} min={0} max={100} defaultValue={100} onChange={(v) => setTone(v / 100)} />
          <Fader horizontal label="space" value={Math.round(space * 100)} min={0} max={100} defaultValue={40} onChange={(v) => setSpace(v / 100)} />
        </div>
      </aside>
      {heard && <GenrePicker hum={heard} initial={disc?.style} onBurn={(st, t) => void burnAndPlay(st, t)} onCancel={() => (setHeard(null), setNote('hum saved in audio'))} />}
    </div>
  )
}

// ---------------------------------------------------------------- 02 Crate

export function CrateScreen() {
  const lib = useLibrary()
  const [list, setList] = useState<string>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [newList, setNewList] = useState('')
  const discs = list === 'all' ? lib.discs : lib.discs.filter((d) => d.playlists.includes(list))
  const current = lib.discs.find((d) => d.id === open)
  const inTrash = list === 'trash'
  useEffect(() => {
    if (inTrash && lib.ready && lib.trash.length === 0) setList('all') // emptied it: back to the crate
  }, [inTrash, lib.ready, lib.trash.length])
  // delete straight from the grid, with a few seconds to undo (it also sits in Recently deleted)
  const [removed, setRemoved] = useState<Disc | null>(null)
  const undoTimer = useRef(0)
  const remove = (d: Disc) => {
    if (open === d.id) setOpen(null)
    void deleteDisc(d.id)
    setRemoved(d)
    clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => setRemoved(null), 6000)
  }
  if (!lib.ready) return <p className="label">loading your crate…</p>
  return (
    <div className="space-y-10">
      {removed && (
        <UndoToast
          text={`moved “${removed.title}” to recently deleted`}
          onUndo={() => {
            void restoreDisc(removed.id)
            clearTimeout(undoTimer.current)
            setRemoved(null)
          }}
        />
      )}
      <div className="grid gap-x-6 lg:grid-cols-12">
        <nav aria-label="Playlists" className="lg:col-span-3">
          <Fig n="05">playlists</Fig>
          <ul className="mt-3 flex gap-2 overflow-x-auto border-ink pb-2 lg:block lg:border-t lg:pb-0">
            {[{ id: 'all', name: 'all discs' }, ...lib.playlists].map((p) => {
              const count = p.id === 'all' ? lib.discs.length : lib.discs.filter((d) => d.playlists.includes(p.id)).length
              const on = list === p.id
              return (
                <li key={p.id} className="group relative shrink-0">
                  <button
                    onClick={() => setList(p.id)}
                    aria-pressed={on}
                    data-tip={p.id === 'all' ? `Show all ${count} discs` : `Show the ${count} disc${count === 1 ? '' : 's'} in “${p.name}”`}
                    className={cx('key flex min-h-12 w-full items-center justify-between gap-6 border border-ink px-3 text-left uppercase tracking-[0.1em] lg:border-0 lg:border-b', on ? 'bg-ink text-ground' : 'hover:bg-panel')}
                  >
                    <span className="text-[12px]">{p.name}</span>
                    <span className="text-[12px] tabular-nums">{count}</span>
                  </button>
                  {p.id !== 'all' && (
                    <button
                      aria-label={`Delete playlist ${p.name}`}
                      onClick={() => {
                        if (list === p.id) setList('all')
                        void deletePlaylist(p.id)
                      }}
                      className="key absolute right-9 top-1/2 hidden min-h-8 -translate-y-1/2 px-2 text-[12px] text-ink-3 hover:text-ink focus-visible:block lg:group-hover:block"
                    >
                      ✕
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {lib.trash.length > 0 && (
            <button
              onClick={() => setList('trash')}
              aria-pressed={inTrash}
              data-tip="Discs you deleted in the last 30 days. Bring them back from here."
              className={cx('key mt-2 flex min-h-12 w-full items-center justify-between gap-6 border border-dashed border-ink px-3 text-left uppercase tracking-[0.1em]', inTrash ? 'bg-ink text-ground' : 'hover:bg-panel')}
            >
              <span className="flex items-center gap-2 text-[12px]">
                <TrashIcon className="h-3.5 w-3.5" /> recently deleted
              </span>
              <span className="text-[12px] tabular-nums">{lib.trash.length}</span>
            </button>
          )}
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (newList.trim()) void createPlaylist(newList).then((p) => setList(p.id))
              setNewList('')
            }}
          >
            <input value={newList} onChange={(e) => setNewList(e.target.value)} placeholder="new playlist" aria-label="New playlist name" className="min-h-11 min-w-0 flex-1 border border-ink bg-panel px-3 text-[13px] lowercase" />
            <Key>+ add</Key>
          </form>
        </nav>

        {inTrash ? (
          <section className="mt-6 lg:col-span-9 lg:mt-0" aria-label="Recently deleted">
            <Fig n="06">recently deleted · {lib.trash.length} · kept for {TRASH_DAYS} days, then gone for good</Fig>
            {lib.trash.length === 0 && <p className="mt-6 text-[14px] text-ink-2">Nothing here. Deleted discs wait here for {TRASH_DAYS} days.</p>}
            <div className="mt-5 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 xl:grid-cols-4">
              {lib.trash.map((t) => {
                const daysLeft = Math.max(1, Math.ceil(TRASH_DAYS - (Date.now() - t.deletedAt) / 86400e3))
                return (
                  <div key={t.id}>
                    <DiscArt info={deckDisc(t.disc)} size="fill" className="w-full max-w-[168px] opacity-60 grayscale-[0.6]" />
                    <p className="mt-3 text-[14px]">{t.disc.title}</p>
                    <p className="label">
                      made {shortDate(t.disc.createdAt)} · deleted {ago(t.deletedAt)} · {daysLeft}d left
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Key onClick={() => void restoreDisc(t.id)} tip={`Put “${t.disc.title}” back in your crate`}>
                        restore
                      </Key>
                      <Key
                        onClick={() => {
                          if (confirm(`Delete “${t.disc.title}” forever? This can't be undone.`)) void purgeDisc(t.id)
                        }}
                        tip="Delete it for good. Can't be undone."
                      >
                        delete forever
                      </Key>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        ) : (
        <section className="mt-6 lg:col-span-9 lg:mt-0" aria-label="Discs">
          <Fig n="06">crate · {discs.length} discs · hover a disc to redesign or delete it</Fig>
          {discs.length === 0 && <p className="mt-6 text-[14px] text-ink-2">No discs here yet. Hum one on the Player (press R), or add discs to this playlist.</p>}
          <div className="mt-5 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 xl:grid-cols-4">
            {discs.map((d) => (
              <div key={d.id} className={cx('group relative', lib.added?.id === d.id && 'disc-added')}>
                <div className="relative w-full max-w-[168px] transition-transform duration-200 ease-out group-hover:-translate-y-0.5 group-focus-within:-translate-y-0.5">
                  <button onClick={() => setOpen(d.id)} className="key block w-full rounded-full" aria-label={`Redesign ${d.title}`} aria-pressed={open === d.id} data-notip>
                    <DiscArt info={deckDisc(d)} size="fill" className="w-full" />
                    {/* hover card: the bottom of the disc turns into a label with the name + what a click does */}
                    <span className="disc-hover pointer-events-none absolute inset-0 overflow-hidden rounded-full" aria-hidden>
                      <span className="absolute inset-x-0 bottom-0 flex h-[50%] flex-col items-center border-t border-ink bg-panel/95 px-[14%] pt-[6%] text-center">
                        <span className="w-full truncate text-[11.5px] font-semibold leading-tight">{d.title}</span>
                        <span className="label mt-0.5 flex items-center gap-1 whitespace-nowrap text-[8.5px] tracking-[0.1em]">
                          <CursorIcon className="h-3 w-3" /> click to redesign
                        </span>
                      </span>
                    </span>
                  </button>
                  <button
                    onClick={() => remove(d)}
                    aria-label={`Delete ${d.title}`}
                    data-tip={`Delete “${d.title}”. It goes to Recently deleted for ${TRASH_DAYS} days.`}
                    className="disc-trash key absolute bottom-[5%] left-1/2 grid h-7 w-7 -translate-x-1/2 place-items-center rounded-full bg-signal text-white shadow-[0_2px_6px_-2px_rgb(0_0_0/0.4)] hover:brightness-110"
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                  </button>
                  {lib.added?.id === d.id && <span className="added-tag label absolute -right-1 top-1 bg-signal px-1.5 py-0.5 text-[9.5px] text-white">new</span>}
                </div>
                <p className="mt-3 text-[14px]">{d.title}</p>
                <p className="label">
                  {styleName(d.style)} · {d.bpm} · {deckDisc(d).keyName}
                  {d.sample ? ' · sample' : ''}
                </p>
                <p className="label mt-0.5 text-ink-3">made {shortDate(d.createdAt)}</p>
              </div>
            ))}
          </div>
        </section>
        )}
      </div>

      {current && (
        <div className="space-y-6">
          <DiscSpec d={current} />
          <section aria-label={`Disc ${current.title}`} className="flex flex-wrap items-end gap-x-8 gap-y-4 border-t border-ink pt-5">
            <label className="min-w-64 flex-1">
              <span className="label">title</span>
              <input
                key={current.id}
                defaultValue={current.title}
                onBlur={(e) => e.target.value.trim() && void updateDisc(current.id, { title: e.target.value.trim() })}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                className="display mt-1 block w-full border-b border-ink bg-transparent text-[44px] normal-case outline-none"
              />
            </label>
            <div>
              <span className="label">playlists</span>
              <div className="mt-1 flex flex-wrap gap-2">
                {lib.playlists.map((p) => (
                  <Key key={p.id} pressed={current.playlists.includes(p.id)} onClick={() => void togglePlaylist(current.id, p.id)}>
                    {p.name}
                  </Key>
                ))}
              </div>
            </div>
            <Key
              onClick={() => remove(current)}
              tip="Move this disc to Recently deleted"
            >
              delete disc
            </Key>
          </section>
          <CoverEditor
            key={current.id}
            info={deckDisc(current)}
            initial={current.art ?? null}
            onSave={(url) => {
              void updateDisc(current.id, { art: url ?? undefined })
              setOpen(null)
            }}
            onClose={() => setOpen(null)}
          />
        </div>
      )}
    </div>
  )
}

/** Everything worth knowing about a disc, spec-sheet style. */
function DiscSpec({ d }: { d: Disc }) {
  const lib = useLibrary()
  const m = useMemo(() => discMusic(d), [d])
  const take = d.takeId ? lib.takes.find((t) => t.id === d.takeId) : undefined
  const info = styleInfo(d.style)
  const rows: [string, string][] = [
    ['made', d.sample ? `starter disc · added ${madeOn(d.createdAt, true)}` : madeOn(d.createdAt, true)],
    ['genre', `${info.name} · ${info.blurb.toLowerCase()}`],
    ['tempo', `${d.bpm} bpm · swing ${Math.round(info.swing * 100)}%`],
    ['length', `${discLength(d.bpm)} · ${BARS} bars, loops`],
    ['key', m.key.name],
    ['chords', m.chords],
    ['tune', `${d.melody.length} notes${take ? ` · from take “${take.title}”, ${madeOn(take.createdAt)}` : ''}`],
    ['drums', d.drums?.length ? 'your beatbox' : info.groove === 'learned' ? 'real drummers (Groove MIDI Dataset)' : info.groove === 'fixed' ? 'fixed pattern' : 'written patterns'],
    ['bass', d.bass?.length ? 'your hummed bass line' : 'follows the chords'],
    ['playlists', d.playlists.length ? lib.playlists.filter((p) => d.playlists.includes(p.id)).map((p) => p.name).join(', ') || '—' : '—'],
  ]
  return (
    <section aria-label={`About ${d.title}`} className="border-t border-ink pt-5">
      <Fig n="06b">disc details</Fig>
      <dl className="mt-3 grid border-t border-ink sm:grid-cols-2 sm:gap-x-8">
        {rows.map(([k, v]) => (
          <div key={k} className="grid min-h-10 grid-cols-[110px_1fr] items-center gap-3 border-b border-ink py-1">
            <dt className="label">{k}</dt>
            <dd className="text-[13px] normal-case">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

// ---------------------------------------------------------------- 03 Recordings

export function RecordingsScreen() {
  const lib = useLibrary()
  const rec = useRecorder()
  const [kind, setKind] = useState<'all' | RecKind>('all')
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [heard, setHeard] = useState<HeardHum | null>(null) // a hum waiting for its genre
  const audio = useRef<HTMLAudioElement | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const current = lib.discs.find((d) => d.id === lib.current) ?? null
  const takes = kind === 'all' ? lib.takes : lib.takes.filter((t) => t.kind === kind)

  useEffect(() => () => audio.current?.pause(), [])
  const toggle = async (t: Take) => {
    audio.current?.pause()
    if (playingId === t.id) return setPlayingId(null)
    const blob = await takeAudio(t.id)
    if (!blob) return
    const a = new Audio(URL.createObjectURL(blob))
    audio.current = a
    a.onended = () => setPlayingId(null)
    setPlayingId(t.id)
    void a.play()
  }
  const recordHum = async () => {
    if (rec.busy) return
    const got = await rec.record({ bpm: 85, style: 'lofi' })
    if (got) {
      const h = await hearHum(got.samples, got.sr, GRID_MARGIN, { bpm: 85 })
      if (h) setHeard(h)
      else setMsg('nothing heard: try a little louder')
    }
    rec.done()
  }
  const importFile = async (f: File) => {
    const got = await fileSamples(f)
    const h = await hearHum(got.samples, got.sr, GRID_MARGIN, { bpm: 85, title: f.name.replace(/\.[^.]+$/, '').toLowerCase() })
    if (h) setHeard(h)
    else setMsg('no notes found in that file')
  }
  const burnHeard = async (style: StyleId, bpm: number) => {
    if (!heard) return
    setHeard(null)
    const d = await burnNotes(heard.melody, { bpm, style, title: heard.title, takeId: heard.takeId, seed: heard.seed })
    setMsg(`burned “${d.title}” as ${styleName(style)} · it's in your crate`)
  }
  const use = async (t: Take) => {
    if (t.kind === 'hum' && t.notes) {
      if (!t.notes.length) return setMsg('no notes in that take: play it to hear what the mic picked up')
      audio.current?.pause()
      setPlayingId(null)
      return setHeard(heardFrom(t.notes, { bpm: t.bpm ?? 85, title: t.title, takeId: t.id, heardAt: t.createdAt }))
    }
    if (!current) return setMsg('put a disc in the HB-1 first: this part goes onto that disc')
    if (t.kind === 'beatbox' && t.hits) await updateDisc(current.id, { drums: t.hits })
    if (t.kind === 'bass' && t.notes) await updateDisc(current.id, { bass: t.notes })
    setMsg(`“${current.title}” now uses this ${t.kind === 'beatbox' ? 'beat' : 'bass line'}`)
  }

  if (!lib.ready) return <p className="label">loading…</p>
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Fig n="07">your audio · raw takes, kept on this device</Fig>
        <div className="flex flex-wrap gap-2">
          <Key signal onClick={() => void recordHum()}>
            {rec.status ?? '● record a hum'}
          </Key>
          {rec.busy && <MicMeter />}
          <Key onClick={() => file.current?.click()}>import file</Key>
          <input
            ref={file}
            type="file"
            accept="audio/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void importFile(f)
              e.target.value = ''
            }}
          />
          {(['all', 'hum', 'beatbox', 'bass'] as const).map((k) => (
            <Key key={k} pressed={kind === k} onClick={() => setKind(k)} tip={k === 'all' ? 'Show every take' : `Only show ${k} takes`}>
              {k}
            </Key>
          ))}
        </div>
      </div>
      {(msg || rec.error) && (
        <p role="status" className="label mt-3 text-ink">
          {rec.error ?? msg}
        </p>
      )}
      {takes.length === 0 ? (
        <p className="mt-8 max-w-prose text-[14px] text-ink-2">No takes yet. Record a hum here or on the Player (press R). Beatbox and bass takes are recorded from the Studio, onto the disc you're working on.</p>
      ) : (
        <ul className="mt-4 border-t border-ink">
          {takes.map((t) => (
            <li key={t.id} className="grid items-center gap-x-5 gap-y-2 border-b border-ink py-3 md:grid-cols-[44px_220px_1fr_160px_auto]">
              <Key label={playingId === t.id ? `Stop ${t.title}` : `Play ${t.title}`} className="!size-11 !rounded-full !px-0" onClick={() => void toggle(t)}>
                {playingId === t.id ? '■' : '▶'}
              </Key>
              <div>
                <input
                  defaultValue={t.title}
                  aria-label="Take name"
                  onBlur={(e) => e.target.value.trim() && void updateTake(t.id, { title: e.target.value.trim() })}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                  className="w-full bg-transparent text-[14px] outline-none focus:border-b focus:border-ink"
                />
                <p className="label">
                  {t.kind} · 0:{String(t.seconds).padStart(2, '0')} · {new Date(t.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                </p>
              </div>
              <Waveform peaks={t.peaks} />
              <p className="label">{t.summary}</p>
              <div className="flex flex-wrap gap-2">
                <Key onClick={() => void use(t)} tip={t.kind === 'hum' ? 'Pick a genre and make a disc' : 'Put this on the disc in the HB-1'}>
                  {t.kind === 'hum' ? 'burn → disc' : t.kind === 'beatbox' ? 'use as drums' : 'use as bass'}
                </Key>
                <Key label={`Delete ${t.title}`} onClick={() => void deleteTake(t.id)}>
                  ✕
                </Key>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="label mt-4">every take is saved in this browser · nothing leaves your device</p>
      {heard && <GenrePicker hum={heard} onBurn={(st, t) => void burnHeard(st, t)} onCancel={() => setHeard(null)} />}
    </div>
  )
}

// ---------------------------------------------------------------- 04 Studio

export function StudioScreen() {
  const lib = useLibrary()
  const rec = useRecorder()
  const disc = lib.discs.find((d) => d.id === lib.current) ?? lib.discs[0] ?? null
  const music = useMemo(() => (disc ? discMusic(disc) : null), [disc])
  const [playing, setPlaying] = useState(false)
  const band = useRef<Band | null>(null)
  const stop = () => {
    band.current?.dispose()
    band.current = null
    setPlaying(false)
  }
  useEffect(() => () => stop(), [])
  const audition = async () => {
    if (!disc || !music) return
    if (playing) return stop()
    await getSession()
    band.current?.dispose()
    const b = await Band.create(disc.style)
    band.current = b
    b.startLoop(music.parts, { bpm: disc.bpm, bars: BARS })
    setPlaying(true)
  }
  // edits land while it plays
  useEffect(() => {
    if (music) band.current?.update({ parts: music.parts })
  }, [music])

  const redo = async (kind: RecKind) => {
    if (!disc || !music || rec.busy) return
    stop()
    const got = await rec.record({ bpm: disc.bpm, style: disc.style, backing: { parts: music.parts, kind } })
    if (got) {
      if (kind === 'hum') {
        const d = await burnHum(got.samples, got.sr, GRID_MARGIN, { bpm: disc.bpm, style: disc.style, title: `${disc.title} re-hum` })
        if (d) {
          await updateDisc(disc.id, { melody: d.melody })
          await deleteDisc(d.id) // keep the take, fold the new tune into this disc
        }
      } else if (kind === 'beatbox') await keepBeatbox(got.samples, got.sr, GRID_MARGIN, disc.bpm, disc.id)
      else await keepBass(got.samples, got.sr, GRID_MARGIN, disc.bpm, disc.id)
    }
    rec.done()
  }

  if (!lib.ready) return <p className="label">loading…</p>
  if (!disc || !music) return <p className="max-w-prose text-[14px] text-ink-2">No discs yet. Hum one on the Player (press R) and it shows up here to edit.</p>

  const grid = { bpm: disc.bpm, bars: BARS }
  // switching genre starts from the tempo you hummed at, so hopping between genres doesn't drift
  const hummedBpm = lib.takes.find((t) => t.id === disc.takeId)?.bpm ?? disc.bpm
  const rows: { name: string; sub: string; body: React.ReactNode; actions: React.ReactNode }[] = [
    { name: 'tune', sub: 'your hum', body: <PianoRoll notes={music.parts.melody} grid={grid} className="h-24" />, actions: <Key onClick={() => void redo('hum')}>re-hum</Key> },
    {
      name: 'drums',
      sub: disc.drums?.length ? 'your beatbox' : 'real drummers',
      body: <DrumGrid hits={music.parts.drums} grid={grid} />,
      actions: (
        <>
          <Key onClick={() => void redo('beatbox')}>beatbox</Key>
          {disc.drums?.length ? <Key onClick={() => void updateDisc(disc.id, { drums: undefined })}>auto</Key> : null}
        </>
      ),
    },
    {
      name: 'bass',
      sub: disc.bass?.length ? 'your bass line' : 'follows chords',
      body: <PianoRoll notes={music.parts.bass} grid={grid} className="h-20" />,
      actions: (
        <>
          <Key onClick={() => void redo('bass')}>hum bass</Key>
          {disc.bass?.length ? <Key onClick={() => void updateDisc(disc.id, { bass: undefined })}>auto</Key> : null}
        </>
      ),
    },
    { name: 'chords', sub: 'from your tune', body: <p className="display text-[44px] normal-case">{music.chords.replaceAll(' – ', ' · ')}</p>, actions: null },
  ]
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Fig n="08">studio · editing: {disc.title}</Fig>
        <div className="flex flex-wrap gap-2">
          <Key onClick={() => void audition()} label={playing ? 'Stop' : 'Play'}>
            {playing ? '■ stop' : '▶ play'}
          </Key>
          {STYLES.map((s) => (
            <Key key={s.id} pressed={disc.style === s.id} onClick={() => void updateDisc(disc.id, { style: s.id, bpm: bpmFor(s.id, hummedBpm) })} tip={s.blurb}>
              {s.name}
            </Key>
          ))}
          <Key onClick={() => void updateDisc(disc.id, { seed: disc.seed + 1 })}>new groove</Key>
          <Key onClick={() => download(partsToMidi(music.parts, disc.bpm), `${disc.title}.mid`)}>export midi</Key>
        </div>
      </div>
      {(rec.status || rec.error) && (
        <p role="status" className="label mt-3 text-signal">
          {rec.error ?? rec.status}
        </p>
      )}
      {rec.busy && <MicMeter className="mt-2" />}
      <div className="mt-4 border-t border-ink">
        {rows.map((r) => (
          <div key={r.name} className="grid items-center gap-x-6 gap-y-3 border-b border-ink py-4 md:grid-cols-[140px_1fr_auto]">
            <div>
              <p className="display text-[28px]">{r.name}</p>
              <p className="label">{r.sub}</p>
            </div>
            <div className="min-w-0">{r.body}</div>
            <div className="flex gap-2">{r.actions}</div>
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap gap-x-14 gap-y-4">
        {[
          ['tempo', pad3(disc.bpm)],
          ['key', short(music.key.name)],
          ['style', styleName(disc.style)],
        ].map(([k, v]) => (
          <div key={k}>
            <p className="label">{k}</p>
            <p className="display text-[72px]">{v}</p>
          </div>
        ))}
      </div>
      <p className="label mt-6">re-hum, beatbox and bass record over the rest of the disc · style and groove changes save to the disc</p>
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
          ['microphone', 'default input · your browser asks the first time'],
          ['latency', 'auto-compensated'],
          ['storage', 'discs, takes, playlists and covers stay in this browser'],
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

// ---------------------------------------------------------------- small shared bits

function UndoToast({ text, onUndo }: { text: string; onUndo: () => void }) {
  return (
    <div role="status" className="toast-in fixed bottom-20 left-1/2 z-40 flex -translate-x-1/2 items-center gap-4 border border-ink bg-ink py-2 pl-4 pr-2 text-[12px] text-ground sm:bottom-8">
      <span>{text}</span>
      <button onClick={onUndo} data-tip="Bring the disc back" className="key min-h-9 border border-ground/40 px-3 text-[11px] font-medium uppercase tracking-[0.12em] hover:bg-ground hover:text-ink">
        undo
      </button>
    </div>
  )
}

export function TrashIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </svg>
  )
}

function CursorIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M5 3l14 7-6 2-2 6z" />
    </svg>
  )
}

const shortDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

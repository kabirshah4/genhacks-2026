import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { animate, stagger } from 'animejs'
import { Dices, Disc3, Drum, Flame, Guitar, Headphones, Mic, Moon, Piano, Play, RotateCcw, Square, Upload, Waves } from 'lucide-react'
import { AudioSession } from '@/audio/session.ts'
import { Band, type Mute, type Parts } from '@/audio/band.ts'
import { analyzeDrums, analyzePitched, arrange, type Role } from '@/engine/analyze.ts'
import { detectOnsets, type Onset } from '@/engine/drums.ts'
import { NOTE_NAMES } from '@/engine/key.ts'
import { STYLES, makeBeat, type StyleId } from '@/engine/styles.ts'
import { BEATS_PER_BAR, STEPS_PER_BAR, barSeconds, stepSeconds, totalSteps, type DrumHit, type DrumType, type Grid, type Note } from '@/engine/types.ts'
import { Ripple } from '@/components/ui/ripple'
import { BorderBeam } from '@/components/ui/border-beam'
import { NumberTicker } from '@/components/ui/number-ticker'
import DetentDial from '@/components/kokonutui/detent-dial'
import { Toggle } from '@/components/base/toggle/toggle'
import { Badge, BadgeWithDot } from '@/components/base/badges/badges'
import { cn } from '@/lib/utils'
import { SafeDecor, canUseWebGL } from '@/components/SafeDecor'

// ThreeUI (WebGL) is decorative: load it lazily so it never blocks the app.
const DotMatrix = lazy(() => import('@designcodeio/threeui/components/DotMatrixBackground').then((m) => ({ default: m.DotMatrixBackground })))

type Phase =
  | { kind: 'idle' }
  | { kind: 'recording'; role: Role; t0: number; recStart: number; recEnd: number }
  | { kind: 'analyzing'; role: Role }
  | { kind: 'loading' }
  | { kind: 'playing'; start: number; loopSec: number }

const STYLE_ICONS: Record<StyleId, typeof Moon> = { lofi: Moon, trap: Flame, boombap: Disc3 }

const LOOPS = 4
const GRID_MARGIN = 0.15 // seconds of audio kept before bar 1 for analysis

const usePrefersReducedMotion = () => {
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  return reduced
}

export default function App() {
  const [bpm, setBpm] = useState(85)
  const grid: Grid = useMemo(() => ({ bpm, bars: 4 }), [bpm])
  const [style, setStyle] = useState<StyleId>('lofi')
  const [seed, setSeed] = useState(0)

  const [myDrums, setMyDrums] = useState<DrumHit[]>([])
  const [bassRaw, setBassRaw] = useState<Note[]>([])
  const [melodyRaw, setMelodyRaw] = useState<Note[]>([])
  const [onsets, setOnsets] = useState<Onset[]>([])
  const [mute, setMute] = useState<Mute>({})
  const [nudgeMs, setNudgeMs] = useState(0)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [audioInfo, setAudioInfo] = useState<{ latencyMs: number; sampleRate: number } | null>(null)
  const reducedMotion = usePrefersReducedMotion()
  const [webgl] = useState(canUseWebGL)

  const session = useRef<AudioSession | null>(null)
  const band = useRef<Band | null>(null)

  const song = useMemo(() => arrange(melodyRaw, bassRaw, grid), [melodyRaw, bassRaw, grid])
  const hasTune = song.melody.length > 0
  const beat = useMemo(() => makeBeat(style, song.key, song.chords, song.melody, grid.bars, seed), [style, song, grid.bars, seed])

  const usingMyDrums = myDrums.length > 0
  const usingMyBass = song.bass.length > 0
  const parts: Parts = {
    drums: usingMyDrums ? myDrums : beat.drums,
    bass: usingMyBass ? song.bass : hasTune ? beat.bass : [],
    melody: song.melody,
    chords: hasTune || usingMyBass ? beat.chords : [],
  }
  const canPlay = hasTune || usingMyDrums || usingMyBass

  const getSession = async () => {
    if (!session.current) {
      const s = await AudioSession.create()
      session.current = s
      setAudioInfo({ latencyMs: Math.round(s.latencyEstimate * 1000), sampleRate: s.sampleRate })
    }
    return session.current
  }

  const stopBand = () => {
    band.current?.dispose()
    band.current = null
  }

  async function record(role: Role) {
    setError(null)
    stopBand()
    try {
      const s = await getSession()
      await s.enableMic()
      const beatSec = 60 / grid.bpm
      const t0 = s.now + 0.3
      const recStart = t0 + barSeconds(grid) // one bar of count-in
      const recEnd = recStart + grid.bars * barSeconds(grid)

      const b = await Band.create(style)
      band.current = b
      b.clicks(t0, BEATS_PER_BAR * (grid.bars + 1), beatSec)
      // Play what already exists so you perform against it. When re-humming the tune,
      // drop the parts that were derived from the old tune.
      const backing: Mute =
        role === 'melody'
          ? { melody: true, chords: true, bass: !usingMyBass, drums: !usingMyDrums || mute.drums }
          : { ...mute, [role]: true }
      b.play(parts, grid, recStart, backing)
      setPhase({ kind: 'recording', role, t0, recStart, recEnd })

      const lat = s.latencyEstimate + nudgeMs / 1000
      const samples = await s.capture(recStart + lat - GRID_MARGIN, recEnd + lat + GRID_MARGIN, setLevel)
      stopBand()
      setLevel(0)
      setPhase({ kind: 'analyzing', role })
      await new Promise((r) => setTimeout(r, 30)) // let the UI paint
      applyTake(role, samples, s.sampleRate, GRID_MARGIN)
    } catch (e) {
      stopBand()
      setError(e instanceof Error ? e.message : String(e))
    }
    setPhase({ kind: 'idle' })
  }

  async function upload(role: Role, file: File) {
    setError(null)
    try {
      const s = await getSession()
      setPhase({ kind: 'analyzing', role })
      const decoded = await s.decodeFile(file)
      // Prepend a little silence so a hit right at 0:00 still registers as an onset.
      const pad = Math.round(GRID_MARGIN * s.sampleRate)
      const samples = new Float32Array(decoded.length + pad)
      samples.set(decoded, pad)
      applyTake(role, samples, s.sampleRate, GRID_MARGIN)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setPhase({ kind: 'idle' })
  }

  function applyTake(role: Role, samples: Float32Array, sr: number, gridStart: number) {
    if (role === 'drums') {
      setMyDrums(analyzeDrums(samples, sr, grid, gridStart))
      setOnsets(detectOnsets(samples, sr))
    } else {
      const notes = analyzePitched(samples, sr, grid, gridStart)
      ;(role === 'bass' ? setBassRaw : setMelodyRaw)(notes)
      if (notes.length === 0) setError(`Didn't catch any notes. Try humming louder or closer to the mic.`)
    }
  }

  function clear(role: Role) {
    if (role === 'drums') setMyDrums([])
    else if (role === 'bass') setBassRaw([])
    else setMelodyRaw([])
  }

  function togglePlay() {
    if (phase.kind === 'playing') {
      stopBand()
      setPhase({ kind: 'idle' })
    } else void startPlayback(parts)
  }

  async function startPlayback(p: Parts) {
    const s = await getSession()
    stopBand()
    setPhase({ kind: 'loading' })
    const b = await Band.create(style)
    band.current = b
    const start = s.now + 0.1
    const loopSec = grid.bars * barSeconds(grid)
    for (let i = 0; i < LOOPS; i++) b.play(p, grid, start + i * loopSec, mute)
    setPhase({ kind: 'playing', start, loopSec })
  }

  /** Pick a different real-drummer groove; keeps playing if it was playing. */
  function reroll() {
    const next = seed + 1
    setSeed(next)
    if (phase.kind !== 'playing') return
    const nb = makeBeat(style, song.key, song.chords, song.melody, grid.bars, next)
    void startPlayback({ ...parts, drums: usingMyDrums ? myDrums : nb.drums })
  }

  function pickStyle(id: StyleId) {
    setStyle(id)
    if (phase.kind === 'playing') {
      stopBand()
      setPhase({ kind: 'idle' })
    }
  }

  // Playhead + countdown driven by the audio clock.
  const [clock, setClock] = useState(0)
  useEffect(() => {
    if (phase.kind !== 'recording' && phase.kind !== 'playing') return
    let raf = 0
    const tick = () => {
      const now = session.current?.now ?? 0
      if (phase.kind === 'playing' && now > phase.start + phase.loopSec * LOOPS) {
        stopBand()
        setPhase({ kind: 'idle' })
        return
      }
      setClock(now)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [phase])

  let playhead: number | null = null
  let countIn: number | null = null
  let recBar = 0
  if (phase.kind === 'recording') {
    const beatSec = 60 / grid.bpm
    if (clock < phase.recStart) {
      countIn = clock < phase.t0 ? 4 : Math.max(1, 4 - Math.floor((clock - phase.t0) / beatSec))
    } else {
      playhead = (clock - phase.recStart) / stepSeconds(grid)
      recBar = Math.min(grid.bars, Math.floor(playhead / STEPS_PER_BAR) + 1)
    }
  } else if (phase.kind === 'playing') {
    playhead = clock < phase.start ? null : ((clock - phase.start) % phase.loopSec) / stepSeconds(grid)
  }

  const busy = phase.kind === 'recording' || phase.kind === 'analyzing' || phase.kind === 'loading'
  const recordingRole = phase.kind === 'recording' ? phase.role : phase.kind === 'analyzing' ? phase.role : null

  const toggleDrum = (step: number, type: DrumType) =>
    setMyDrums((d) => {
      const base = d.length ? d : beat.drums // editing the auto beat turns it into yours
      return base.some((h) => h.step === step && h.type === type)
        ? base.filter((h) => !(h.step === step && h.type === type))
        : [...base, { step, type }].sort((a, b) => a.step - b.step)
    })

  // ----- hum status copy
  let humTitle: ReactNode = 'Hum your tune'
  let humSub: ReactNode = 'Press record. After a one-bar count-in, hum for 4 bars. "Da da daaa" works best.'
  if (recordingRole === 'melody' && phase.kind === 'recording') {
    humTitle = countIn !== null ? <span className="tabular-nums">Count-in · {countIn}</span> : <span className="tabular-nums">Recording · bar {recBar} of {grid.bars}</span>
    humSub = countIn !== null ? 'Get ready to hum on the next "1".' : 'Keep going, the click keeps time for you.'
  } else if (recordingRole === 'melody') {
    humTitle = (
      <span className="inline-flex items-center gap-3">
        <span className="eq text-accent" aria-hidden>
          <i /><i /><i /><i /><i />
        </span>
        Listening…
      </span>
    )
    humSub = 'Turning your hum into notes, a key and chords.'
  } else if (hasTune) {
    humTitle = (
      <>
        <NumberTicker value={song.melody.length} className="text-ink" /> notes in {song.key.name}
      </>
    )
    humSub = 'Pick a vibe and press play. Hum again any time.'
  }

  return (
    <div className="min-h-dvh bg-ground text-ink">
      <div className="mx-auto max-w-[980px] px-4 pb-28 pt-8 sm:px-6 sm:pt-12">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-4xl font-extrabold tracking-[-0.035em] sm:text-5xl">Ghost Band</h1>
            <p className="mt-1 text-ink-2">Hum a tune. Get a beat.</p>
          </div>
          <p className="inline-flex items-center gap-2 text-sm text-muted">
            <Headphones className="size-4" aria-hidden /> Headphones on, so the click stays out of your take
          </p>
        </header>

        {error && (
          <p role="alert" className="mt-6 rounded-xl border border-rec/30 bg-rec/10 px-4 py-3 text-sm text-[#ffaaa1]">
            {error}
          </p>
        )}

        {/* ---------- 1 · Hum */}
        <section aria-labelledby="hum-h" className="relative mt-8 overflow-hidden rounded-3xl border border-line bg-surface">
          {!reducedMotion && webgl && (
            <SafeDecor>
            <Suspense fallback={null}>
              <div className="pointer-events-none absolute inset-0 opacity-60 [mask-image:linear-gradient(to_right,black,transparent_70%)]" aria-hidden>
                <DotMatrix className="h-full w-full" opacity={0.3} hue={20} speed={0.6} mouseAmount={0} />
              </div>
            </Suspense>
            </SafeDecor>
          )}
          <div className="relative grid items-center gap-6 p-5 pr-20 sm:grid-cols-[auto_1fr] sm:p-8 sm:pr-24">
            <RecordButton
              recording={recordingRole === 'melody' && phase.kind === 'recording'}
              analyzing={recordingRole === 'melody' && phase.kind === 'analyzing'}
              disabled={busy || phase.kind === 'playing'}
              hasTake={hasTune}
              level={level}
              onClick={() => record('melody')}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Step 1 · Your tune</p>
              <h2 id="hum-h" className="mt-1 font-display text-2xl font-bold tracking-[-0.02em] sm:text-3xl" aria-live="polite">
                {humTitle}
              </h2>
              <p className="mt-1 max-w-prose text-ink-2">{humSub}</p>
            </div>
            <div className="absolute right-5 top-5 sm:right-8 sm:top-8">
              <UploadButton label="Upload a hum (audio file starting on beat 1)" disabled={busy} onFile={(f) => upload('melody', f)} />
            </div>
          </div>
          <div className="relative px-5 pb-5 sm:px-8 sm:pb-8">
            <NoteRoll notes={song.melody} grid={grid} playhead={playhead} animateKey={melodyRaw} reducedMotion={reducedMotion} />
          </div>
        </section>

        {/* ---------- 2 · Vibe */}
        <section aria-labelledby="vibe-h" className="mt-10">
          <h2 id="vibe-h" className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
            Step 2 · Pick a vibe
          </h2>
          <div role="radiogroup" aria-labelledby="vibe-h" className="mt-3 grid gap-3 sm:grid-cols-3">
            {STYLES.map((s) => {
              const Icon = STYLE_ICONS[s.id]
              const on = style === s.id
              return (
                <button
                  key={s.id}
                  role="radio"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => pickStyle(s.id)}
                  className={cn(
                    'relative flex min-h-[112px] flex-col items-start gap-1 overflow-hidden rounded-2xl border p-4 text-left',
                    on ? 'border-accent/40 bg-surface-2' : 'border-line bg-surface hover:border-[#363a40]',
                  )}
                >
                  <Icon className={cn('size-6', on ? 'text-accent' : 'text-muted')} aria-hidden />
                  <span className="mt-1 font-display text-lg font-bold">{s.name}</span>
                  <span className="text-sm text-ink-2">{s.blurb}</span>
                  {on && !reducedMotion && <BorderBeam size={70} duration={7} colorFrom="#ffb224" colorTo="#ff4d3d" borderWidth={1.5} />}
                </button>
              )
            })}
          </div>
        </section>

        {/* ---------- 3 · Play */}
        <section aria-labelledby="play-h" className="mt-10 rounded-3xl border border-line bg-surface p-5 sm:p-6">
          <h2 id="play-h" className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
            Step 3 · Play
          </h2>
          <div className="mt-4 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={togglePlay}
                  disabled={busy || !canPlay}
                  className="inline-flex h-14 min-w-[168px] items-center justify-center gap-2 rounded-full bg-accent px-7 text-lg font-semibold text-accent-ink hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {phase.kind === 'playing' ? <Square className="size-5 fill-current" aria-hidden /> : <Play className="size-5 fill-current" aria-hidden />}
                  {phase.kind === 'playing' ? 'Stop' : phase.kind === 'loading' ? 'Loading…' : 'Play beat'}
                </button>
                <button
                  onClick={reroll}
                  disabled={busy || !canPlay || style === 'trap'}
                  title={style === 'trap' ? 'Trap uses one fixed pattern' : 'Swap in a different real drummer groove'}
                  className="inline-flex h-14 items-center gap-2 rounded-full border border-line px-5 font-medium text-ink-2 hover:border-[#3a3e45] hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Dices className="size-5" aria-hidden /> New groove
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                {hasTune || usingMyBass ? (
                  <>
                    <BadgeWithDot type="pill-color" color="brand" size="md">
                      {song.key.name}
                    </BadgeWithDot>
                    {song.chords.map((c, i) => (
                      <Badge key={i} type="pill-color" color="gray" size="md">
                        <span className="font-mono">{c.name}</span>
                      </Badge>
                    ))}
                  </>
                ) : (
                  <span className="text-sm text-muted">Hum a tune to get a key and chords.</span>
                )}
              </div>
            </div>
            <div className="self-center">
              <DetentDial label="BPM" min={60} max={140} step={1} value={bpm} defaultValue={85} onValueChange={(v) => setBpm(Math.round(v))} formatValue={(v) => `${Math.round(v)}`} size={168} disabled={busy} />
            </div>
          </div>
        </section>

        {/* ---------- The band */}
        <section aria-labelledby="band-h" className="mt-10">
          <h2 id="band-h" className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
            The band
          </h2>
          <div className="mt-3 grid gap-3">
            {(['drums', 'bass'] as const).map((role) => {
              const mine = role === 'drums' ? usingMyDrums : usingMyBass
              const shown = role === 'drums' ? parts.drums : parts.bass
              const isRec = recordingRole === role
              return (
                <article key={role} className={cn('rounded-2xl border bg-surface p-4 sm:p-5', isRec ? 'border-rec/50' : 'border-line')}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="grid size-10 place-items-center rounded-xl bg-surface-2 text-ink-2">
                        {role === 'drums' ? <Drum className="size-5" aria-hidden /> : <Guitar className="size-5" aria-hidden />}
                      </span>
                      <div>
                        <h3 className="flex items-center gap-2 font-display text-lg font-bold">
                          {role === 'drums' ? 'Drums' : 'Bass'}
                          {shown.length > 0 && (
                            <BadgeWithDot type="pill-color" color={mine ? 'success' : 'gray'} size="sm">
                              {mine ? 'your voice' : 'auto'}
                            </BadgeWithDot>
                          )}
                        </h3>
                        <p className="text-sm text-ink-2">
                          {isRec && phase.kind === 'recording'
                            ? countIn !== null
                              ? `Count-in · ${countIn}`
                              : `Recording · bar ${recBar} of ${grid.bars}`
                            : role === 'drums'
                              ? 'Grooves from real drummers. Or beatbox your own: "b" kick, "k" snare, "ts" hat.'
                              : 'Follows your chords. Or hum your own low line.'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Toggle aria-label={`${role} on`} isSelected={!mute[role]} onChange={(v) => setMute({ ...mute, [role]: !v })} size="md" />
                      {mine && (
                        <IconButton label={`Back to the auto ${role}`} disabled={busy} onClick={() => clear(role)}>
                          <RotateCcw className="size-4" />
                        </IconButton>
                      )}
                      <UploadButton label={`Upload ${role} audio starting on beat 1`} disabled={busy} onFile={(f) => upload(role, f)} small />
                      <button
                        onClick={() => record(role)}
                        disabled={busy || phase.kind === 'playing'}
                        className={cn(
                          'inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40',
                          isRec ? 'bg-rec text-white' : 'bg-surface-2 text-ink hover:bg-[#23272c]',
                        )}
                      >
                        <Mic className="size-4" aria-hidden /> {isRec ? (phase.kind === 'analyzing' ? 'Listening…' : 'Recording') : 'Use my voice'}
                      </button>
                    </div>
                  </div>
                  {isRec && phase.kind === 'recording' && <LevelMeter level={level} />}
                  <div className="mt-4">
                    {role === 'drums' ? (
                      <DrumGrid hits={shown as DrumHit[]} grid={grid} playhead={playhead} onToggle={toggleDrum} />
                    ) : (
                      <NoteRoll notes={shown as Note[]} grid={grid} playhead={playhead} />
                    )}
                  </div>
                </article>
              )
            })}
            <div className="flex flex-wrap gap-x-8 gap-y-3 rounded-2xl border border-line bg-surface px-4 py-4 sm:px-5">
              <MixToggle icon={<Piano className="size-4" aria-hidden />} label="Chords" on={!mute.chords} onChange={(v) => setMute({ ...mute, chords: !v })} />
              <MixToggle icon={<Waves className="size-4" aria-hidden />} label="Your tune" on={!mute.melody} onChange={(v) => setMute({ ...mute, melody: !v })} />
            </div>
          </div>
        </section>

        <footer className="mt-14 space-y-4 text-sm text-muted">
          <p className="max-w-prose">
            Drum grooves learned from real drummers in the{' '}
            <a className="underline decoration-line underline-offset-4 hover:text-ink" href="https://magenta.tensorflow.org/datasets/groove" target="_blank" rel="noreferrer">
              Groove MIDI Dataset
            </a>{' '}
            (Google Magenta, CC BY 4.0). Drum, 808 and piano samples are public domain:{' '}
            <a className="underline decoration-line underline-offset-4 hover:text-ink" href="https://github.com/stargatedaw/stargate-sample-pack" target="_blank" rel="noreferrer">
              Stargate sample pack
            </a>
            ,{' '}
            <a className="underline decoration-line underline-offset-4 hover:text-ink" href="https://github.com/sgossner/VCSL" target="_blank" rel="noreferrer">
              VCSL
            </a>
            .
          </p>
          <details className="rounded-xl border border-dashed border-line p-4">
            <summary className="cursor-pointer select-none">Tuning and debug</summary>
            <div className="mt-3 space-y-2 font-mono text-xs [overflow-wrap:anywhere]">
              <label className="flex flex-col gap-1">
                Timing nudge {nudgeMs} ms (raise it if notes land late on the grid)
                <input type="range" min={-150} max={250} step={5} value={nudgeMs} onChange={(e) => setNudgeMs(+e.target.value)} className="accent-[#ffb224]" />
              </label>
              <p>Latency estimate: {audioInfo?.latencyMs ?? '—'} ms · sample rate {audioInfo?.sampleRate ?? '—'}</p>
              <p>Tune raw pitches: {song.melody.map((n) => `${n.rawMidi.toFixed(1)}→${noteName(n.midi)}`).join('  ') || '—'}</p>
              <p>Bass raw pitches: {song.bass.map((n) => `${n.rawMidi.toFixed(1)}→${noteName(n.midi)}`).join('  ') || '—'}</p>
              <p>Beatbox onsets (type · brightness · low end):</p>
              <ul>
                {onsets.map((o, i) => (
                  <li key={i}>
                    {o.time.toFixed(2)}s · {o.type} · {Math.round(o.brightnessHz)} Hz · {o.lowRatio.toFixed(2)}
                  </li>
                ))}
              </ul>
            </div>
          </details>
        </footer>
      </div>
    </div>
  )
}

const noteName = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`

// ---------------------------------------------------------------- pieces

function RecordButton({
  recording,
  analyzing,
  disabled,
  hasTake,
  level,
  onClick,
}: {
  recording: boolean
  analyzing: boolean
  disabled: boolean
  hasTake: boolean
  level: number
  onClick: () => void
}) {
  return (
    <div className="relative grid size-[120px] place-items-center justify-self-start">
      {recording && <Ripple mainCircleSize={110} mainCircleOpacity={0.3} numCircles={4} className="[mask-image:none]" />}
      <button
        onClick={onClick}
        disabled={disabled}
        aria-label={recording ? 'Recording your tune' : hasTake ? 'Hum your tune again' : 'Record your tune'}
        className={cn(
          'relative grid size-[104px] place-items-center rounded-full border-4 disabled:cursor-not-allowed',
          recording ? 'border-rec bg-rec/15' : 'border-[#3a1915] bg-surface-2 hover:border-rec/60',
          disabled && !recording && !analyzing && 'opacity-50',
        )}
      >
        <span
          className={cn('block bg-rec transition-[border-radius,transform] duration-200 ease-out', recording ? 'size-9 rounded-lg' : 'size-12 rounded-full')}
          style={recording ? { transform: `scale(${1 + Math.min(0.25, level * 2)})` } : undefined}
        />
      </button>
    </div>
  )
}

function IconButton({ label, children, disabled, onClick }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="grid size-11 place-items-center rounded-full border border-line text-ink-2 hover:border-[#3a3e45] hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  )
}

function UploadButton({ label, disabled, onFile, small }: { label: string; disabled: boolean; onFile: (f: File) => void; small?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={cn(
          'grid place-items-center rounded-full border border-line text-ink-2 hover:border-[#3a3e45] hover:text-ink disabled:cursor-not-allowed disabled:opacity-40',
          small ? 'size-11' : 'size-12',
        )}
      >
        <Upload className="size-4" aria-hidden />
      </button>
      <input
        ref={input}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onFile(f)
          e.target.value = ''
        }}
      />
    </>
  )
}

function MixToggle({ icon, label, on, onChange }: { icon: ReactNode; label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 text-ink-2">
      <span className="text-muted">{icon}</span>
      <Toggle label={label} isSelected={on} onChange={onChange} size="md" />
    </div>
  )
}

function LevelMeter({ level }: { level: number }) {
  return (
    <div className="mt-3 h-1 overflow-hidden rounded-full bg-surface-2" aria-hidden>
      <div className="h-full w-full origin-left rounded-full bg-rec transition-transform duration-75 ease-linear" style={{ transform: `scaleX(${Math.min(1, level * 4)})` }} />
    </div>
  )
}

function GridLines({ grid, height }: { grid: Grid; height: number }) {
  const lines = []
  for (let s = 0; s <= totalSteps(grid); s += 4) {
    lines.push(<line key={s} x1={s} x2={s} y1={0} y2={height} className={s % STEPS_PER_BAR === 0 ? 'bar' : 'beat'} />)
  }
  return <>{lines}</>
}

function Playhead({ x, height }: { x: number | null; height: number }) {
  if (x === null || x < 0) return null
  return <line x1={x} x2={x} y1={0} y2={height} className="playhead" />
}

function DrumGrid({ hits, grid, playhead, onToggle }: { hits: DrumHit[]; grid: Grid; playhead: number | null; onToggle: (step: number, type: DrumType) => void }) {
  const steps = totalSteps(grid)
  const rowH = 1.4
  // Rows top→bottom like a drum machine: hat, snare, kick
  const rows: DrumType[] = ['hat', 'snare', 'kick']
  const h = rowH * rows.length
  return (
    <div className="flex gap-2">
      <div className="flex w-10 shrink-0 flex-col justify-around py-1 text-[11px] font-medium uppercase tracking-wider text-muted" aria-hidden>
        {rows.map((r) => (
          <span key={r}>{r}</span>
        ))}
      </div>
      <svg className="roll h-[120px] w-full rounded-lg" viewBox={`0 0 ${steps} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Drum pattern, ${hits.length} hits`}>
        {rows.map((t, row) =>
          Array.from({ length: steps }, (_, s) => (
            <rect key={`${t}${s}`} x={s + 0.1} y={row * rowH + 0.15} width={0.8} height={rowH - 0.3} rx={0.15} className="cell" onClick={() => onToggle(s, t)} />
          )),
        )}
        {hits.map((x, i) => {
          const row = rows.indexOf(x.type)
          const sub = !Number.isInteger(x.step) // 32nd-note roll hit
          return (
            <rect
              key={i}
              x={x.step + 0.1}
              y={row * rowH + 0.15}
              width={sub ? 0.4 : 0.8}
              height={rowH - 0.3}
              rx={0.15}
              className={`hit ${x.type}`}
              opacity={0.4 + 0.6 * (x.velocity ?? 0.8)}
              onClick={() => Number.isInteger(x.step) && onToggle(x.step, x.type)}
            />
          )
        })}
        <GridLines grid={grid} height={h} />
        <Playhead x={playhead} height={h} />
      </svg>
    </div>
  )
}

function NoteRoll({
  notes,
  grid,
  playhead,
  animateKey,
  reducedMotion,
}: {
  notes: Note[]
  grid: Grid
  playhead: number | null
  animateKey?: unknown
  reducedMotion?: boolean
}) {
  const steps = totalSteps(grid)
  const pitches = notes.map((n) => n.midi)
  const lo = notes.length ? Math.min(...pitches) - 2 : 58
  const hi = notes.length ? Math.max(...pitches) + 2 : 70
  const rows = hi - lo + 1
  const rowH = 4.2 / Math.max(rows, 8)
  const h = rows * rowH
  const svg = useRef<SVGSVGElement>(null)

  // anime.js: when a new take lands, notes drop onto the roll one after another.
  // A rare, earned moment, so a little delight is fine; skipped under reduced motion.
  useEffect(() => {
    if (!animateKey || reducedMotion || !svg.current) return
    const els = svg.current.querySelectorAll('.note')
    if (!els.length) return
    const a = animate(els, { opacity: [0, 1], translateY: [-0.6, 0], delay: stagger(28), duration: 420, ease: 'outExpo' })
    return () => {
      a.revert()
    }
  }, [animateKey, reducedMotion])

  return (
    <svg ref={svg} className="roll h-[120px] w-full rounded-lg bg-[#111316]" viewBox={`0 0 ${steps} ${h}`} preserveAspectRatio="none" role="img" aria-label={notes.length ? `${notes.length} notes` : 'No notes yet'}>
      <GridLines grid={grid} height={h} />
      {notes.map((n, i) => (
        <rect key={i} x={n.step + 0.05} y={(hi - n.midi) * rowH} width={n.length - 0.1} height={rowH} rx={Math.min(0.3, rowH / 2)} className="note">
          <title>{noteName(n.midi)}</title>
        </rect>
      ))}
      <Playhead x={playhead} height={h} />
    </svg>
  )
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, MotionConfig } from 'motion/react'
import { animate, stagger } from 'animejs'
import { Microphone, PauseSolid, PlaySolid, Shuffle, Undo, Upload } from 'iconoir-react'
import { AudioSession } from '@/audio/session.ts'
import { Band, type Mute, type Parts } from '@/audio/band.ts'
import { analyzeDrums, analyzePitched, arrange, type Role } from '@/engine/analyze.ts'
import { detectOnsets, type Onset } from '@/engine/drums.ts'
import { NOTE_NAMES } from '@/engine/key.ts'
import { STYLES, makeBeat, type StyleId } from '@/engine/styles.ts'
import { BEATS_PER_BAR, STEPS_PER_BAR, barSeconds, stepSeconds, totalSteps, type DrumHit, type DrumType, type Grid, type Note } from '@/engine/types.ts'
import { Toggle } from '@/components/base/toggle/toggle'
import { cn } from '@/lib/utils'

type Phase =
  | { kind: 'idle' }
  | { kind: 'recording'; role: Role; t0: number; recStart: number; recEnd: number }
  | { kind: 'analyzing'; role: Role }
  | { kind: 'loading' }
  | { kind: 'playing'; start: number; loopSec: number }

const LOOPS = 4
const GRID_MARGIN = 0.15 // seconds of audio kept before bar 1 for analysis

// Critically damped by default (Apple: damping 1.0, response ~0.35 s). No bounce on things that simply appear.
const SPRING = { type: 'spring', bounce: 0, duration: 0.35 } as const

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
  const [levels, setLevels] = useState<number[]>([])
  const [error, setError] = useState<string | null>(null)
  const [audioInfo, setAudioInfo] = useState<{ latencyMs: number; sampleRate: number } | null>(null)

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
    setLevels([])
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
      const samples = await s.capture(recStart + lat - GRID_MARGIN, recEnd + lat + GRID_MARGIN, (l) => setLevels((prev) => [...prev.slice(-79), l]))
      stopBand()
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
      if (notes.length === 0) setError('No notes came through. Try humming a little louder, closer to the mic.')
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
  const activeRole = phase.kind === 'recording' || phase.kind === 'analyzing' ? phase.role : null
  const humRecording = activeRole === 'melody' && phase.kind === 'recording'

  const toggleDrum = (step: number, type: DrumType) =>
    setMyDrums((d) => {
      const base = d.length ? d : beat.drums // editing the auto beat turns it into yours
      return base.some((h) => h.step === step && h.type === type)
        ? base.filter((h) => !(h.step === step && h.type === type))
        : [...base, { step, type }].sort((a, b) => a.step - b.step)
    })

  // ----- status line under the record button
  let status: ReactNode = hasTune ? `${song.melody.length} notes · ${song.key.name}` : 'Tap to hum your tune'
  if (humRecording) status = countIn !== null ? `${countIn}` : `Bar ${recBar} of ${grid.bars}`
  else if (activeRole === 'melody')
    status = (
      <span className="inline-flex items-center gap-2">
        <span className="eq text-tint" aria-hidden>
          <i />
          <i />
          <i />
          <i />
        </span>
        Listening
      </span>
    )

  const roleStatus = (role: Role) =>
    activeRole === role ? (phase.kind === 'recording' ? (countIn !== null ? `Starting in ${countIn}` : `Recording, bar ${recBar} of ${grid.bars}`) : 'Listening…') : null

  return (
    <MotionConfig reducedMotion="user" transition={SPRING}>
      <div className="min-h-dvh bg-page text-ink">
        <main className="mx-auto max-w-[720px] px-4 pb-40 pt-10 sm:px-6 sm:pt-16">
          {/* Large title */}
          <header className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-[34px] font-bold leading-[1.1] tracking-[-0.022em] sm:text-[44px]">Ghost Band</h1>
              <p className="mt-1 text-[17px] text-ink-2">Hum a tune. Get a beat.</p>
            </div>
            <UploadButton label="Open an audio file of your hum" disabled={busy} onFile={(f) => upload('melody', f)} />
          </header>

          {/* Record */}
          <section aria-label="Record your tune" className="mt-12 flex flex-col items-center text-center">
            <RecordButton recording={humRecording} disabled={busy || phase.kind === 'playing'} hasTake={hasTune} onClick={() => record('melody')} />
            <p className="mt-5 min-h-7 text-[20px] font-semibold tracking-[-0.015em] tabular-nums" aria-live="polite">
              {status}
            </p>
            <p className="mt-1 max-w-[34ch] text-[15px] text-ink-2">
              {humRecording
                ? countIn !== null
                  ? 'Start humming on the next beat.'
                  : 'The click keeps time. Headphones help.'
                : hasTune
                  ? 'Hum again any time.'
                  : 'You get one bar of clicks, then four bars to hum. Wear headphones.'}
            </p>
            <div className="mt-6 h-10 w-full">{humRecording && <LiveWave levels={levels} />}</div>
          </section>

          <div className="mt-2 overflow-hidden rounded-xl bg-cell">
            <NoteRoll notes={song.melody} grid={grid} playhead={playhead} animateKey={melodyRaw} label="Your tune" />
          </div>

          {error && (
            <p role="alert" className="mt-4 text-center text-[15px] text-rec">
              {error}
            </p>
          )}

          {/* Style */}
          <section aria-labelledby="style-h" className="mt-12">
            <h2 id="style-h" className="px-4 text-[13px] text-ink-2">
              Style
            </h2>
            <Segmented className="mt-2" value={style} onChange={(v) => pickStyle(v as StyleId)} disabled={busy} options={STYLES.map((s) => ({ value: s.id, label: s.name }))} />
            <p className="mt-2 px-4 text-[13px] text-ink-2">{STYLES.find((s) => s.id === style)?.blurb}.</p>
          </section>

          {/* Tracks: an inset grouped list */}
          <section aria-labelledby="tracks-h" className="mt-10">
            <h2 id="tracks-h" className="px-4 text-[13px] text-ink-2">
              Tracks
            </h2>
            <div className="mt-2 overflow-hidden rounded-xl bg-cell">
              {(['drums', 'bass'] as const).map((role, i) => {
                const mine = role === 'drums' ? usingMyDrums : usingMyBass
                const shown = role === 'drums' ? parts.drums : parts.bass
                const live = roleStatus(role)
                return (
                  <div key={role} className={cn('px-4 py-3', i > 0 && 'border-t border-sep')}>
                    <div className="flex min-h-11 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-[17px] font-medium">{role === 'drums' ? 'Drums' : 'Bass'}</h3>
                        <p className={cn('text-[13px]', live ? 'text-rec' : 'text-ink-2')}>
                          {live ?? (mine ? 'Your voice' : role === 'drums' ? 'Grooves from real drummers' : 'Follows your chords')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        {mine && (
                          <IconButton label={`Use the automatic ${role} again`} disabled={busy} onClick={() => clear(role)}>
                            <Undo className="size-5" />
                          </IconButton>
                        )}
                        <IconButton
                          label={role === 'drums' ? 'Beatbox your own drums' : 'Hum your own bass line'}
                          disabled={busy || phase.kind === 'playing'}
                          onClick={() => record(role)}
                          active={activeRole === role}
                        >
                          <Microphone className="size-5" />
                        </IconButton>
                        <UploadButton label={`Open an audio file for the ${role}`} disabled={busy} onFile={(f) => upload(role, f)} />
                        <span className="ml-2">
                          <Toggle aria-label={`Play ${role}`} isSelected={!mute[role]} onChange={(v: boolean) => setMute({ ...mute, [role]: !v })} size="md" />
                        </span>
                      </div>
                    </div>
                    <div className="mt-2">
                      {role === 'drums' ? (
                        <DrumGrid hits={shown as DrumHit[]} grid={grid} playhead={playhead} onToggle={toggleDrum} />
                      ) : (
                        <NoteRoll notes={shown as Note[]} grid={grid} playhead={playhead} label="Bass" compact />
                      )}
                    </div>
                  </div>
                )
              })}
              <ListToggle
                label="Chords"
                detail={hasTune || usingMyBass ? song.chords.map((c) => c.name).join(' – ') : 'From your tune'}
                on={!mute.chords}
                onChange={(v) => setMute({ ...mute, chords: !v })}
              />
              <ListToggle label="Your tune" detail={hasTune ? song.key.name : 'Not recorded yet'} on={!mute.melody} onChange={(v) => setMute({ ...mute, melody: !v })} />
            </div>
            <p className="mt-2 px-4 text-[13px] text-ink-2">Tap the drum grid to add or remove hits.</p>
          </section>

          <footer className="mt-12 space-y-4 px-4 text-[13px] text-ink-2">
            <p>
              Drum grooves learned from real drummers in the{' '}
              <a className="text-ink underline decoration-ink-3 underline-offset-2" href="https://magenta.tensorflow.org/datasets/groove" target="_blank" rel="noreferrer">
                Groove MIDI Dataset
              </a>{' '}
              (Google Magenta, CC BY 4.0). Drum, 808 and piano samples are public domain, from the{' '}
              <a className="text-ink underline decoration-ink-3 underline-offset-2" href="https://github.com/stargatedaw/stargate-sample-pack" target="_blank" rel="noreferrer">
                Stargate sample pack
              </a>{' '}
              and{' '}
              <a className="text-ink underline decoration-ink-3 underline-offset-2" href="https://github.com/sgossner/VCSL" target="_blank" rel="noreferrer">
                VCSL
              </a>
              .
            </p>
            <details>
              <summary className="cursor-pointer select-none">Timing and debug</summary>
              <div className="mt-3 space-y-2 font-mono text-xs [overflow-wrap:anywhere]">
                <label className="flex flex-col gap-1">
                  Timing nudge {nudgeMs} ms (raise it if notes land late on the grid)
                  <input type="range" min={-150} max={250} step={5} value={nudgeMs} onChange={(e) => setNudgeMs(+e.target.value)} className="accent-[var(--orange)]" />
                </label>
                <p>
                  Latency estimate: {audioInfo?.latencyMs ?? '—'} ms · sample rate {audioInfo?.sampleRate ?? '—'}
                </p>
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
        </main>

        {/* Transport: a floating translucent bar, like a mini player. It materializes once there's something to play. */}
        <AnimatePresence>
          {canPlay && (
            <motion.div
              className="fixed inset-x-0 bottom-0 z-10 px-3 pb-[max(12px,env(safe-area-inset-bottom))]"
              initial={{ opacity: 0, y: 24, filter: 'blur(8px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: 24, filter: 'blur(8px)' }}
            >
              <div className="material mx-auto flex max-w-[720px] items-center gap-3 rounded-2xl px-3 py-2.5 sm:gap-4 sm:px-4">
                <button
                  onClick={togglePlay}
                  disabled={busy}
                  aria-label={phase.kind === 'playing' ? 'Pause' : 'Play'}
                  className="grid size-12 shrink-0 place-items-center rounded-full bg-ink text-page disabled:opacity-40"
                >
                  {phase.kind === 'playing' ? <PauseSolid className="size-6" /> : <PlaySolid className="ml-0.5 size-6" />}
                </button>
                <label className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="sr-only">Tempo</span>
                  <input
                    type="range"
                    min={60}
                    max={140}
                    value={bpm}
                    disabled={busy}
                    onChange={(e) => setBpm(+e.target.value)}
                    className="h-11 w-full min-w-0 accent-[var(--label)]"
                    aria-valuetext={`${bpm} beats per minute`}
                  />
                  <span className="w-16 shrink-0 text-right text-[15px] font-medium tabular-nums">{bpm} BPM</span>
                </label>
                <IconButton label={style === 'trap' ? 'Trap uses one fixed groove' : 'Try a different groove'} disabled={busy || style === 'trap'} onClick={reroll}>
                  <Shuffle className="size-5" />
                </IconButton>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  )
}

const noteName = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`

// ---------------------------------------------------------------- controls

/** Voice Memos-style: a red circle that springs into a rounded square while recording. */
function RecordButton({ recording, disabled, hasTake, onClick }: { recording: boolean; disabled: boolean; hasTake: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={recording ? 'Recording' : hasTake ? 'Hum your tune again' : 'Record your tune'}
      className={cn('grid size-[88px] place-items-center rounded-full border-[3px] border-ink-3', disabled && !recording && 'opacity-40')}
    >
      <motion.span className="block bg-rec" initial={false} animate={recording ? { width: 32, height: 32, borderRadius: 8 } : { width: 68, height: 68, borderRadius: 34 }} />
    </button>
  )
}

/** iOS-style segmented control; the thumb springs to the selection and can be interrupted mid-flight. */
function Segmented({
  value,
  onChange,
  options,
  disabled,
  className,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  disabled?: boolean
  className?: string
}) {
  return (
    <div role="radiogroup" className={cn('flex rounded-[10px] bg-fill p-[3px]', disabled && 'opacity-50', className)}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <button key={o.value} role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(o.value)} className="relative min-h-11 flex-1 rounded-[8px] text-[15px] font-medium">
            {on && <motion.span layoutId="seg-thumb" className="absolute inset-0 rounded-[8px] bg-thumb shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)]" />}
            <span className="relative">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}

function IconButton({ label, children, disabled, onClick, active }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn('grid size-11 shrink-0 place-items-center rounded-full disabled:opacity-30', active ? 'text-rec' : 'text-tint hover:bg-fill')}
    >
      {children}
    </button>
  )
}

function UploadButton({ label, disabled, onFile }: { label: string; disabled: boolean; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <IconButton label={label} disabled={disabled} onClick={() => input.current?.click()}>
        <Upload className="size-5" />
      </IconButton>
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

function ListToggle({ label, detail, on, onChange }: { label: string; detail: ReactNode; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex min-h-[60px] items-center justify-between gap-3 border-t border-sep px-4 py-2">
      <div className="min-w-0">
        <p className="text-[17px] font-medium">{label}</p>
        <p className="truncate text-[13px] text-ink-2">{detail}</p>
      </div>
      <Toggle aria-label={`Play ${label.toLowerCase()}`} isSelected={on} onChange={onChange} size="md" />
    </div>
  )
}

/** Continuous feedback while recording: the mic level drawn as it arrives. */
function LiveWave({ levels }: { levels: number[] }) {
  const n = 80
  const padded = Array<number>(Math.max(0, n - levels.length)).fill(0).concat(levels)
  return (
    <svg viewBox={`0 0 ${n * 4} 40`} className="h-10 w-full" preserveAspectRatio="none" aria-hidden>
      {padded.map((l, i) => {
        const h = Math.max(2, Math.min(40, l * 260))
        return <rect key={i} x={i * 4} y={20 - h / 2} width={2} height={h} rx={1} fill="var(--red)" opacity={0.35 + 0.65 * (i / n)} />
      })}
    </svg>
  )
}

// ---------------------------------------------------------------- timelines

function GridLines({ grid, height }: { grid: Grid; height: number }) {
  const lines = []
  for (let s = 4; s < totalSteps(grid); s += 4) {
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
  const rows: DrumType[] = ['hat', 'snare', 'kick'] // top→bottom, like a drum machine
  const names: Record<DrumType, string> = { hat: 'Hat', snare: 'Snare', kick: 'Kick' }
  const h = rowH * rows.length
  return (
    <div className="flex gap-3">
      <div className="flex w-10 shrink-0 flex-col justify-around text-[11px] text-ink-2" aria-hidden>
        {rows.map((r) => (
          <span key={r}>{names[r]}</span>
        ))}
      </div>
      <svg className="roll h-[96px] w-full" viewBox={`0 0 ${steps} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Drum pattern with ${hits.length} hits`}>
        {rows.map((t, row) =>
          Array.from({ length: steps }, (_, s) => (
            <rect key={`${t}${s}`} x={s + 0.12} y={row * rowH + 0.2} width={0.76} height={rowH - 0.4} rx={0.2} className="cell" onClick={() => onToggle(s, t)} />
          )),
        )}
        {hits.map((x, i) => {
          const row = rows.indexOf(x.type)
          const sub = !Number.isInteger(x.step) // 32nd-note roll hit
          return (
            <rect
              key={i}
              x={x.step + 0.12}
              y={row * rowH + 0.2}
              width={sub ? 0.38 : 0.76}
              height={rowH - 0.4}
              rx={0.2}
              className="hit"
              opacity={0.35 + 0.65 * (x.velocity ?? 0.8)}
              onClick={() => Number.isInteger(x.step) && onToggle(x.step, x.type)}
            />
          )
        })}
        <Playhead x={playhead} height={h} />
      </svg>
    </div>
  )
}

function NoteRoll({ notes, grid, playhead, animateKey, label, compact }: { notes: Note[]; grid: Grid; playhead: number | null; animateKey?: unknown; label: string; compact?: boolean }) {
  const steps = totalSteps(grid)
  const pitches = notes.map((n) => n.midi)
  const lo = notes.length ? Math.min(...pitches) - 2 : 58
  const hi = notes.length ? Math.max(...pitches) + 2 : 70
  const rows = hi - lo + 1
  const rowH = 4.2 / Math.max(rows, 8)
  const h = rows * rowH
  const svg = useRef<SVGSVGElement>(null)

  // When a new take lands, the notes fade in left to right, in the order you hummed them.
  useEffect(() => {
    if (!animateKey || !svg.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const els = svg.current.querySelectorAll('.note')
    if (!els.length) return
    const a = animate(els, { opacity: [0, 1], delay: stagger(18), duration: 260, ease: 'outQuad' })
    return () => {
      a.revert()
    }
  }, [animateKey])

  return (
    <svg
      ref={svg}
      className={cn('roll w-full', compact ? 'h-[72px]' : 'h-[120px]')}
      viewBox={`0 0 ${steps} ${h}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={notes.length ? `${label}: ${notes.length} notes` : `${label}: empty`}
    >
      <GridLines grid={grid} height={h} />
      {notes.map((n, i) => (
        <rect key={i} x={n.step + 0.06} y={(hi - n.midi) * rowH} width={n.length - 0.12} height={rowH} rx={Math.min(0.25, rowH / 2)} className="note">
          <title>{noteName(n.midi)}</title>
        </rect>
      ))}
      <Playhead x={playhead} height={h} />
    </svg>
  )
}

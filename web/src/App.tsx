import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { AudioSession } from './audio/session.ts'
import { Band, type Mute, type Parts } from './audio/band.ts'
import { analyzeDrums, analyzePitched, arrange, type Role } from './engine/analyze.ts'
import { detectOnsets, type Onset } from './engine/drums.ts'
import { NOTE_NAMES } from './engine/key.ts'
import { STYLES, makeBeat, type StyleId } from './engine/styles.ts'
import {
  BEATS_PER_BAR,
  DRUM_TYPES,
  STEPS_PER_BAR,
  barSeconds,
  stepSeconds,
  totalSteps,
  type DrumHit,
  type DrumType,
  type Grid,
  type Note,
} from './engine/types.ts'

type Phase =
  | { kind: 'idle' }
  | { kind: 'recording'; role: Role; t0: number; recStart: number; recEnd: number }
  | { kind: 'analyzing'; role: Role }
  | { kind: 'playing'; start: number; loopSec: number }
  | { kind: 'loading' }

const ROLES: Record<Role, { emoji: string; title: string; hint: string }> = {
  melody: { emoji: '🎤', title: 'Your tune', hint: 'Hum it — "da da daaa" separates notes best.' },
  drums: { emoji: '🥁', title: 'Drums', hint: 'Auto-made from your hum. Or beatbox your own: "b" kick, "k" snare, "ts" hat.' },
  bass: { emoji: '🎸', title: 'Bass', hint: 'Auto-made from your chords. Or hum your own low line.' },
}

const LOOPS = 4
const GRID_MARGIN = 0.15 // seconds of audio kept before bar 1 for analysis

export default function App() {
  const [bpm, setBpm] = useState(85)
  const grid: Grid = useMemo(() => ({ bpm, bars: 4 }), [bpm])
  const [style, setStyle] = useState<StyleId>('lofi')

  const [myDrums, setMyDrums] = useState<DrumHit[]>([])
  const [bassRaw, setBassRaw] = useState<Note[]>([])
  const [melodyRaw, setMelodyRaw] = useState<Note[]>([])
  const [onsets, setOnsets] = useState<Onset[]>([])
  const [mute, setMute] = useState<Mute>({})
  const [nudgeMs, setNudgeMs] = useState(0)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [showDebug, setShowDebug] = useState(false)
  const [audioInfo, setAudioInfo] = useState<{ latencyMs: number; sampleRate: number } | null>(null)

  const session = useRef<AudioSession | null>(null)
  const band = useRef<Band | null>(null)

  const song = useMemo(() => arrange(melodyRaw, bassRaw, grid), [melodyRaw, bassRaw, grid])
  const hasTune = song.melody.length > 0
  const [seed, setSeed] = useState(0)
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
      if (notes.length === 0) setError(`Didn't catch any notes — try humming louder or closer to the mic.`)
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
  let banner = ''
  if (phase.kind === 'recording') {
    const beatSec = 60 / grid.bpm
    if (clock < phase.recStart) {
      const n = Math.max(1, Math.floor((clock - phase.t0) / beatSec) + 1)
      banner = clock < phase.t0 ? 'Get ready…' : `Count-in: ${Math.min(n, 4)}`
    } else {
      playhead = (clock - phase.recStart) / stepSeconds(grid)
      banner = `Recording — bar ${Math.min(grid.bars, Math.floor(playhead / STEPS_PER_BAR) + 1)} of ${grid.bars}`
    }
  } else if (phase.kind === 'playing') {
    playhead = ((clock - phase.start) % phase.loopSec) / stepSeconds(grid)
    if (clock < phase.start) playhead = null
  }

  const busy = phase.kind === 'recording' || phase.kind === 'analyzing' || phase.kind === 'loading'

  const toggleDrum = (step: number, type: DrumType) =>
    setMyDrums((d) => {
      const base = d.length ? d : beat.drums // editing the auto beat turns it into yours
      return base.some((h) => h.step === step && h.type === type)
        ? base.filter((h) => !(h.step === step && h.type === type))
        : [...base, { step, type }].sort((a, b) => a.step - b.step)
    })

  const roleCard = (role: Role) => {
    const r = ROLES[role]
    const isRec = phase.kind === 'recording' && phase.role === role
    const isAnalyzing = phase.kind === 'analyzing' && phase.role === role
    const mine = role === 'drums' ? usingMyDrums : role === 'bass' ? usingMyBass : hasTune
    const shown = role === 'drums' ? parts.drums : role === 'bass' ? parts.bass : parts.melody
    const primary = role === 'melody'
    return (
      <section key={role} className={`role ${isRec ? 'live' : ''} ${primary ? 'primary' : ''}`}>
        <div className="role-head">
          <div>
            <h2>
              {r.emoji} {r.title}{' '}
              {!primary && shown.length > 0 && <span className={`badge ${mine ? 'mine' : 'auto'}`}>{mine ? 'your voice' : 'auto'}</span>}
            </h2>
            <p className="hint">{r.hint}</p>
          </div>
          <div className="role-actions">
            {!primary && (
              <label className="mute">
                <input type="checkbox" checked={!mute[role]} onChange={(e) => setMute({ ...mute, [role]: !e.target.checked })} /> on
              </label>
            )}
            {!primary && mine && (
              <button className="ghost" disabled={busy} onClick={() => clear(role)} title="Go back to the auto-generated part">
                ↺ Auto
              </button>
            )}
            <label className={`upload ${busy ? 'disabled' : ''}`} title="Analyze an audio file that starts on beat 1">
              ⬆
              <input
                type="file"
                accept="audio/*"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) upload(role, f)
                  e.target.value = ''
                }}
              />
            </label>
            <button className={`rec ${primary ? 'big' : 'small'}`} disabled={busy || phase.kind === 'playing'} onClick={() => record(role)}>
              {isRec ? '● Recording' : isAnalyzing ? 'Listening…' : primary ? (hasTune ? '● Hum again' : '● Hum your tune') : '● Use my voice'}
            </button>
          </div>
        </div>
        {isRec && <div className="meter" style={{ transform: `scaleX(${Math.min(1, level * 4)})` }} />}
        {role === 'drums' ? (
          <DrumGrid hits={shown as DrumHit[]} grid={grid} playhead={playhead} onToggle={toggleDrum} />
        ) : (
          <NoteRoll notes={shown as Note[]} grid={grid} playhead={playhead} />
        )}
      </section>
    )
  }

  return (
    <div className="app">
      <header>
        <h1>
          Ghost Band <span className="tag">prototype</span>
        </h1>
        <p className="sub">Hum a tune. Get a beat.</p>
      </header>

      <p className="tip">🎧 Wear headphones so the click doesn't leak into your recording.</p>
      {error && <p className="error">{error}</p>}
      {banner && <div className="banner">{banner}</div>}

      <h3 className="step">1 · Hum</h3>
      {roleCard('melody')}

      <h3 className="step">2 · Pick a vibe</h3>
      <div className="styles">
        {STYLES.map((s) => (
          <button key={s.id} className={`style ${style === s.id ? 'on' : ''}`} onClick={() => pickStyle(s.id)} disabled={busy}>
            <span className="style-emoji">{s.emoji}</span>
            <b>{s.name}</b>
            <span className="style-blurb">{s.blurb}</span>
          </button>
        ))}
      </div>

      <h3 className="step">3 · Play</h3>
      <section className="controls">
        <button className="play" disabled={busy || !canPlay} onClick={togglePlay}>
          {phase.kind === 'playing' ? '■ Stop' : phase.kind === 'loading' ? 'Loading sounds…' : '▶ Play beat'}
        </button>
        <button className="ghost" disabled={busy || !canPlay || style === 'trap'} onClick={reroll} title={style === 'trap' ? 'Trap uses a fixed pattern' : 'Pick a different real drummer groove'}>
          🎲 New groove
        </button>
        <label>
          Tempo <b>{bpm}</b> BPM
          <input type="range" min={60} max={140} value={bpm} disabled={busy} onChange={(e) => setBpm(+e.target.value)} />
        </label>
        <span className="key">
          {hasTune || usingMyBass ? (
            <>
              Key <b>{song.key.name}</b> · {song.chords.map((c) => c.name).join(' → ')}
            </>
          ) : (
            'Hum a tune to get a key + chords'
          )}
        </span>
      </section>

      <h3 className="step">The band</h3>
      {roleCard('drums')}
      {roleCard('bass')}
      <section className="chords-row">
        <label className="mute">
          <input type="checkbox" checked={!mute.chords} onChange={(e) => setMute({ ...mute, chords: !e.target.checked })} /> 🎹 Chords
        </label>
        <label className="mute">
          <input type="checkbox" checked={!mute.melody} onChange={(e) => setMute({ ...mute, melody: !e.target.checked })} /> 🎤 Your tune
        </label>
      </section>

      <footer>
        <p className="credits">
          Drum grooves learned from real drummers in the{' '}
          <a href="https://magenta.tensorflow.org/datasets/groove" target="_blank" rel="noreferrer">Groove MIDI Dataset</a> (Google Magenta, CC BY 4.0). Drum, 808 and piano samples are public domain (CC0):{' '}
          <a href="https://github.com/stargatedaw/stargate-sample-pack" target="_blank" rel="noreferrer">Stargate sample pack</a>,{' '}
          <a href="https://github.com/sgossner/VCSL" target="_blank" rel="noreferrer">VCSL</a>.
        </p>
        <button className="link" onClick={() => setShowDebug(!showDebug)}>
          {showDebug ? 'Hide' : 'Show'} tuning / debug
        </button>
        {showDebug && (
          <div className="debug">
            <label>
              Timing nudge <b>{nudgeMs} ms</b> (raise if notes land late on the grid)
              <input type="range" min={-150} max={250} step={5} value={nudgeMs} onChange={(e) => setNudgeMs(+e.target.value)} />
            </label>
            <p>Latency estimate: {audioInfo?.latencyMs ?? '—'} ms · sample rate {audioInfo?.sampleRate ?? '—'}</p>
            <p>Tune raw pitches: {song.melody.map((n) => `${n.rawMidi.toFixed(1)}→${noteName(n.midi)}`).join('  ') || '—'}</p>
            <p>Bass raw pitches: {song.bass.map((n) => `${n.rawMidi.toFixed(1)}→${noteName(n.midi)}`).join('  ') || '—'}</p>
            <p>Beatbox onsets (type · brightness · low-end):</p>
            <ul>
              {onsets.map((o, i) => (
                <li key={i}>
                  {o.time.toFixed(2)}s · {o.type} · {Math.round(o.brightnessHz)} Hz · {o.lowRatio.toFixed(2)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </footer>
    </div>
  )
}

const noteName = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`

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

function DrumGrid({
  hits,
  grid,
  playhead,
  onToggle,
}: {
  hits: DrumHit[]
  grid: Grid
  playhead: number | null
  onToggle: (step: number, type: DrumType) => void
}) {
  const steps = totalSteps(grid)
  const rowH = 1.4
  const h = rowH * DRUM_TYPES.length
  // Order rows top→bottom: hat, snare, kick (like a drum machine)
  const rows: DrumType[] = ['hat', 'snare', 'kick']
  return (
    <svg className="roll" viewBox={`0 0 ${steps} ${h}`} preserveAspectRatio="none">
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
            opacity={0.45 + 0.55 * (x.velocity ?? 0.8)}
            onClick={() => Number.isInteger(x.step) && onToggle(x.step, x.type)}
          />
        )
      })}
      <GridLines grid={grid} height={h} />
      <Playhead x={playhead} height={h} />
    </svg>
  )
}

function NoteRoll({ notes, grid, playhead }: { notes: Note[]; grid: Grid; playhead: number | null }) {
  const steps = totalSteps(grid)
  const pitches = notes.map((n) => n.midi)
  const lo = notes.length ? Math.min(...pitches) - 2 : 58
  const hi = notes.length ? Math.max(...pitches) + 2 : 70
  const rows = hi - lo + 1
  const rowH = 4.2 / Math.max(rows, 8)
  const h = rows * rowH
  return (
    <svg className="roll" viewBox={`0 0 ${steps} ${h}`} preserveAspectRatio="none">
      <rect x={0} y={0} width={steps} height={h} className="bg" />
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

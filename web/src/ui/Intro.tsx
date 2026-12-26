// Opening moment: a hum draws itself as a wobbly line, snaps into notes on the grid,
// a beat lands under it, then the machine's name stamps in and the page lifts away.
// It's the whole app in three seconds. Plays once per tab; click, tap or any key skips;
// people who prefer reduced motion never see it.

import { useEffect, useState } from 'react'

const KEY = 'murmur-intro-seen'
const TOTAL_MS = 3300

// one little melody, used for both the hum line and the notes it snaps to (16 steps, rows 0–7 top→bottom)
const MELODY = [
  { step: 0, len: 2, row: 5 },
  { step: 2, len: 1, row: 4 },
  { step: 3, len: 1, row: 3 },
  { step: 4, len: 3, row: 1 },
  { step: 7, len: 1, row: 2 },
  { step: 8, len: 2, row: 3 },
  { step: 10, len: 1, row: 4 },
  { step: 11, len: 1, row: 2 },
  { step: 12, len: 4, row: 0 },
]
const KICKS = [0, 6, 8, 11]
const SNARES = [4, 12]
const W = 640
const STEP = W / 16
const ROW = 22

// a hum is never on pitch: wander around each note, slide between them
function humPath() {
  let d = ''
  let y0 = MELODY[0].row * ROW + ROW / 2
  for (const n of MELODY) {
    const y = n.row * ROW + ROW / 2
    const x0 = n.step * STEP
    const x1 = (n.step + n.len) * STEP
    d += d ? ` C ${x0 - STEP * 0.3} ${y0}, ${x0} ${y}, ${x0 + STEP * 0.4} ${y + 3}` : `M 0 ${y + 6} Q ${STEP * 0.3} ${y - 4}, ${STEP * 0.5} ${y}`
    for (let x = x0 + STEP * 0.4; x < x1; x += STEP / 3) d += ` S ${x + STEP / 6} ${y + (Math.sin(x * 0.7) * 5)}, ${Math.min(x + STEP / 3, x1)} ${y + Math.sin(x * 1.3) * 3}`
    y0 = y
  }
  return d
}
const HUM = humPath()

export function Intro() {
  const [show, setShow] = useState(() => {
    try {
      if (new URLSearchParams(location.search).has('intro')) return true // ?intro replays it (handy for demos)
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false
      return sessionStorage.getItem(KEY) !== '1'
    } catch {
      return true
    }
  })
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    if (!show) return
    try {
      sessionStorage.setItem(KEY, '1')
    } catch {
      /* private mode: just show it */
    }
    const lift = setTimeout(() => setLeaving(true), TOTAL_MS - 600)
    const done = setTimeout(() => setShow(false), TOTAL_MS)
    const skip = () => {
      setLeaving(true)
      setTimeout(() => setShow(false), 450)
    }
    addEventListener('keydown', skip, { once: true })
    return () => {
      clearTimeout(lift)
      clearTimeout(done)
      removeEventListener('keydown', skip)
    }
  }, [show])

  if (!show) return null
  return (
    <div
      className={`intro fixed inset-0 z-[60] flex cursor-pointer flex-col items-center justify-center bg-ground px-6 ${leaving ? 'intro-leave' : ''}`}
      onPointerDown={() => {
        setLeaving(true)
        setTimeout(() => setShow(false), 450)
      }}
      aria-hidden
    >
      <p className="label intro-fade mb-6 self-center" style={{ animationDelay: '0ms' }}>
        fig. 00 · hum
      </p>

      <svg viewBox={`-8 -8 ${W + 16} ${8 * ROW + 70}`} className="w-full max-w-[640px] overflow-visible">
        {/* grid */}
        {Array.from({ length: 17 }, (_, i) => (
          <line key={i} x1={i * STEP} x2={i * STEP} y1={0} y2={8 * ROW + 52} className="intro-grid" style={{ animationDelay: `${i * 18}ms` }} stroke="currentColor" strokeOpacity={i % 4 === 0 ? 0.22 : 0.08} />
        ))}
        {/* the hum */}
        <path d={HUM} fill="none" stroke="var(--color-ink)" strokeWidth={2.2} strokeLinecap="round" pathLength={1} className="intro-hum" />
        {/* …snaps to notes */}
        {MELODY.map((n, i) => (
          <rect
            key={i}
            x={n.step * STEP + 2}
            y={n.row * ROW + 3}
            width={n.len * STEP - 4}
            height={ROW - 6}
            fill="var(--color-signal)"
            className="intro-note"
            style={{ animationDelay: `${1150 + i * 55}ms` }}
          />
        ))}
        {/* …and a beat lands under it */}
        {KICKS.map((s) => (
          <rect key={`k${s}`} x={s * STEP + 6} y={8 * ROW + 30} width={STEP - 12} height={18} fill="var(--color-ink)" className="intro-hit" style={{ animationDelay: `${1700 + s * 30}ms` }} />
        ))}
        {SNARES.map((s) => (
          <rect key={`s${s}`} x={s * STEP + 6} y={8 * ROW + 14} width={STEP - 12} height={12} fill="var(--color-ink-2)" className="intro-hit" style={{ animationDelay: `${1760 + s * 30}ms` }} />
        ))}
      </svg>

      <div className="mt-10 overflow-hidden">
        <h2 className="display intro-stamp text-[88px] sm:text-[160px]">HB-1</h2>
      </div>
      <p className="label intro-fade mt-3" style={{ animationDelay: '2250ms' }}>
        murmur · hum it, hear it as a beat
      </p>
      <p className="label intro-fade absolute bottom-8 text-ink-3" style={{ animationDelay: '900ms' }}>
        click or press any key to skip
      </p>
    </div>
  )
}

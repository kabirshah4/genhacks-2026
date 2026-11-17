// Small building blocks shared by the tabs.

import { useMemo, useRef, type ReactNode } from 'react'
import { drawLabel, type LabelInfo } from '@/three/labels.ts'
import { useMicLevel } from './recording.ts'
import { STEPS_PER_BAR, totalSteps, type DrumHit, type DrumType, type Grid, type Note } from '@/engine/types.ts'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

/** "fig. 02 · device": the spec-sheet figure label. */
export function Fig({ n, children, className }: { n: string; children: ReactNode; className?: string }) {
  return (
    <p className={cx('label', className)}>
      fig. {n} · {children}
    </p>
  )
}

/** Hairline-boxed hardware key. */
export function Key({
  children,
  signal,
  onClick,
  className,
  label,
  pressed,
  tip,
}: {
  children: ReactNode
  signal?: boolean
  onClick?: () => void
  className?: string
  label?: string
  pressed?: boolean
  tip?: string // short hover hint, shown by the global tooltip (data-tip)
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      data-tip={tip}
      className={cx(
        'key inline-flex min-h-11 items-center justify-center gap-2 border px-3 text-[11px] font-medium uppercase tracking-[0.12em]',
        signal ? 'border-signal bg-signal text-white' : pressed ? 'border-ink bg-ink text-ground' : 'border-ink bg-panel text-ink hover:bg-white',
        className,
      )}
    >
      {children}
    </button>
  )
}

/** A disc printed with its label, drawn flat (for lists and grids). */
export function DiscArt({ info, size, dashed, className }: { info: LabelInfo; size: number | 'fill'; dashed?: boolean; className?: string }) {
  const src = useMemo(() => info.art ?? drawLabel(info).toDataURL('image/png'), [info])
  return (
    <div
      className={cx('relative aspect-square shrink-0 rounded-full', className)}
      style={{
        width: size === 'fill' ? undefined : size,
        background: 'conic-gradient(from 40deg, #dfe1e4, #f2d6e6, #d5e7f3, #e0f2d6, #f2ead6, #dfe1e4)',
        boxShadow: '0 1px 0 rgb(255 255 255 / 0.6) inset, 0 6px 14px -6px rgb(0 0 0 / 0.35)',
        outline: dashed ? '1px dashed #111' : undefined,
      }}
    >
      {!dashed && <img src={src} alt="" className="absolute rounded-full" style={{ inset: '5.8%', width: '88.4%', height: '88.4%' }} />}
      {/* clear hub + hole */}
      <div className="absolute rounded-full" style={{ inset: '33%', background: 'rgb(235 238 242 / 0.85)', boxShadow: 'inset 0 0 0 1px rgb(0 0 0 / 0.08)' }} />
      <div className="absolute rounded-full bg-ground" style={{ inset: '43.3%', boxShadow: 'inset 0 1px 2px rgb(0 0 0 / 0.35)' }} />
    </div>
  )
}

/** Deterministic fake waveform for sample takes (real takes will draw their audio). */
export function Waveform({ seed = 1, peaks, className }: { seed?: number; peaks?: number[]; className?: string }) {
  const bars = useMemo(() => {
    if (peaks?.length) return peaks.map((p) => Math.max(0.04, p))
    const state = { s: seed * 9301 + 49297 }
    const r = () => {
      state.s = (state.s * 9301 + 49297) % 233280
      return state.s / 233280
    }
    return Array.from({ length: 120 }, (_, i) => {
      const env = 0.35 + 0.65 * Math.abs(Math.sin(i / 9 + seed))
      return Math.max(0.06, env * (0.4 + 0.6 * r()))
    })
  }, [seed, peaks])
  return (
    <svg viewBox={`0 0 ${bars.length * 2} 40`} preserveAspectRatio="none" className={cx('h-8 w-full', className)} aria-hidden>
      {bars.map((h, i) => (
        <rect key={i} x={i * 2} y={20 - h * 18} width={1} height={h * 36} fill="#111" />
      ))}
    </svg>
  )
}

function GridLines({ grid, height }: { grid: Grid; height: number }) {
  const out = []
  for (let s = 4; s < totalSteps(grid); s += 4)
    out.push(<line key={s} x1={s} x2={s} y1={0} y2={height} stroke={s % STEPS_PER_BAR === 0 ? '#111' : '#c9c9c4'} strokeWidth={s % STEPS_PER_BAR === 0 ? 0.06 : 0.03} />)
  return <>{out}</>
}

export function PianoRoll({ notes, grid, className }: { notes: Note[]; grid: Grid; className?: string }) {
  const steps = totalSteps(grid)
  const lo = notes.length ? Math.min(...notes.map((n) => n.midi)) - 2 : 58
  const hi = notes.length ? Math.max(...notes.map((n) => n.midi)) + 2 : 70
  const rowH = 4 / Math.max(hi - lo + 1, 8)
  const h = (hi - lo + 1) * rowH
  return (
    <svg viewBox={`0 0 ${steps} ${h}`} preserveAspectRatio="none" className={cx('w-full', className)} role="img" aria-label={`${notes.length} notes`}>
      <GridLines grid={grid} height={h} />
      {notes.map((n, i) => (
        <rect key={i} x={n.step + 0.08} y={(hi - n.midi) * rowH} width={n.length - 0.16} height={rowH} fill="#111" />
      ))}
    </svg>
  )
}

export function DrumGrid({ hits, grid, className }: { hits: DrumHit[]; grid: Grid; className?: string }) {
  const steps = totalSteps(grid)
  const rows: DrumType[] = ['hat', 'snare', 'kick']
  const rowH = 1.4
  return (
    <div className={cx('flex gap-3', className)}>
      <div className="flex w-12 shrink-0 flex-col justify-around" aria-hidden>
        {rows.map((r) => (
          <span key={r} className="label">
            {r}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${steps} ${rowH * 3}`} preserveAspectRatio="none" className="h-24 w-full" role="img" aria-label={`Drum pattern, ${hits.length} hits`}>
        {rows.map((t, row) => Array.from({ length: steps }, (_, s) => <rect key={t + s} x={s + 0.14} y={row * rowH + 0.22} width={0.72} height={rowH - 0.44} fill="#dcdcd8" />))}
        {hits.map((x, i) => (
          <rect
            key={i}
            x={x.step + 0.14}
            y={rows.indexOf(x.type) * rowH + 0.22}
            width={Number.isInteger(x.step) ? 0.72 : 0.36}
            height={rowH - 0.44}
            fill="#111"
            opacity={0.35 + 0.65 * (x.velocity ?? 0.8)}
          />
        ))}
      </svg>
    </div>
  )
}

export const SampleTag = () => <span className="label border border-dashed border-ink-3 px-1.5 py-0.5 text-ink-3">sample</span>

/**
 * Hardware-style fader. Accessible slider (arrow keys, Page Up/Down, Home/End,
 * double-click to reset), tracks the pointer 1:1 from wherever you grab the cap.
 */
export function Fader({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  format = (v) => String(v),
  onChange,
  horizontal,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  defaultValue: number
  format?: (v: number) => string
  onChange: (v: number) => void
  horizontal?: boolean
}) {
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef<{ start: number; v: number } | null>(null)
  const frac = (value - min) / (max - min)
  const snap = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step))
  const len = () => {
    const r = track.current!.getBoundingClientRect()
    return horizontal ? r.width : r.height
  }
  const pos = (e: React.PointerEvent) => (horizontal ? e.clientX : -e.clientY)
  return (
    <div className={cx('flex select-none items-center', horizontal ? 'w-full gap-3' : 'flex-col gap-2')}>
      {horizontal && <span className="label w-12 shrink-0">{label}</span>}
      {!horizontal && <span className="text-[12px] font-medium tabular-nums">{format(value)}</span>}
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        className={cx('relative touch-none outline-offset-4', horizontal ? 'h-8 flex-1 cursor-ew-resize' : 'h-36 w-9 cursor-ns-resize')}
        onDoubleClick={() => onChange(defaultValue)}
        onKeyDown={(e) => {
          const big = (max - min) / 10
          const d = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big }[e.key]
          if (d !== undefined) onChange(snap(value + d))
          else if (e.key === 'Home') onChange(min)
          else if (e.key === 'End') onChange(max)
          else return
          e.preventDefault()
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          const r = track.current!.getBoundingClientRect()
          // grabbing the cap keeps the offset; clicking the slot jumps there
          const capAt = horizontal ? r.left + frac * r.width : r.bottom - frac * r.height
          const onCap = Math.abs((horizontal ? e.clientX : e.clientY) - capAt) < 12
          const v = onCap ? value : snap(min + (horizontal ? (e.clientX - r.left) / r.width : (r.bottom - e.clientY) / r.height) * (max - min))
          if (!onCap) onChange(v)
          drag.current = { start: pos(e), v }
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          onChange(snap(drag.current.v + ((pos(e) - drag.current.start) / len()) * (max - min)))
        }}
        onPointerUp={() => {
          drag.current = null
        }}
      >
        {/* slot and ticks */}
        <div className={cx('absolute bg-ink', horizontal ? 'inset-x-0 top-1/2 h-[2px] -translate-y-1/2' : 'inset-y-0 left-1/2 w-[2px] -translate-x-1/2')} />
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <div
            key={t}
            className={cx('absolute bg-ink-3', horizontal ? 'top-1/2 h-2.5 w-px -translate-y-1/2' : 'left-1/2 h-px w-3.5 -translate-x-1/2')}
            style={horizontal ? { left: `${t * 100}%` } : { bottom: `${t * 100}%` }}
          />
        ))}
        {/* the cap */}
        <div
          className={cx(
            'absolute border border-ink bg-[linear-gradient(#f4f4f2,#cfd0d2)] shadow-[0_2px_3px_rgb(0_0_0/0.25)]',
            horizontal ? 'top-1/2 h-6 w-4 -translate-x-1/2 -translate-y-1/2' : 'left-1/2 h-4 w-8 -translate-x-1/2 translate-y-1/2',
          )}
          style={horizontal ? { left: `${frac * 100}%` } : { bottom: `${frac * 100}%` }}
        >
          <div className={cx('absolute bg-ink', horizontal ? 'inset-y-1 left-1/2 w-px' : 'inset-x-1 top-1/2 h-px')} />
        </div>
      </div>
      {horizontal ? <span className="w-12 shrink-0 text-right text-[12px] font-medium tabular-nums">{format(value)}</span> : <span className="label">{label}</span>}
    </div>
  )
}

/** Live mic meter for recording: 12 segments, -50 dB to -10 dB. */
export function MicMeter({ className }: { className?: string }) {
  const rms = useMicLevel()
  const db = rms > 0 ? 20 * Math.log10(rms) : -100
  const lit = Math.round(Math.min(1, Math.max(0, (db + 50) / 40)) * 12)
  return (
    <div className={cx('flex items-center gap-2', className)} role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={12} aria-valuenow={lit}>
      <span className="label">mic</span>
      <span className="flex gap-[2px]" aria-hidden>
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className={cx('h-3 w-2', i < lit ? (i >= 10 ? 'bg-signal' : 'bg-ink') : 'bg-faint')} />
        ))}
      </span>
      <span className="label text-ink-3">{lit < 2 ? 'hum louder' : lit >= 11 ? 'too loud' : ''}</span>
    </div>
  )
}

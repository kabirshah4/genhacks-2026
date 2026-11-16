// Draw your own disc cover. The canvas is the disc's printed face: its edge is the disc's
// printable edge, and the dashed inner ring marks the clear hub (nothing prints there).

import { useEffect, useRef, useState } from 'react'
import { drawLabel, type LabelInfo } from '@/three/labels.ts'
import { Fig, Key, cx } from './parts.tsx'

const SIZE = 1024
const HUB = 0.39 // clear hub, as a fraction of the radius (matches the 3D disc)
const COLORS = ['#111111', '#f4f1ea', '#ff5a1f', '#f0b65a', '#2d6a66', '#5b8bd9', '#d9658b', '#8f8b82']
const SIZES = [{ name: 's', px: 8 }, { name: 'm', px: 22 }, { name: 'l', px: 56 }] as const
type Tool = 'brush' | 'eraser' | 'fill' | 'text'

export function CoverEditor({ info, initial, onSave, onClose }: { info: LabelInfo; initial: string | null; onSave: (dataUrl: string | null) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    root.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
  }, [])
  const [tool, setTool] = useState<Tool>('brush')
  const [color, setColor] = useState(COLORS[2])
  const [size, setSize] = useState<number>(SIZES[1].px)
  const [text, setText] = useState(info.name)
  const history = useRef<ImageData[]>([])
  const last = useRef<{ x: number; y: number } | null>(null)

  const ctx = () => canvas.current!.getContext('2d', { willReadFrequently: true })!
  const snapshot = () => {
    history.current.push(ctx().getImageData(0, 0, SIZE, SIZE))
    if (history.current.length > 25) history.current.shift()
  }

  // start from the saved cover, or from the disc's printed style
  useEffect(() => {
    const g = ctx()
    if (initial) {
      const img = new Image()
      img.onload = () => g.drawImage(img, 0, 0, SIZE, SIZE)
      img.src = initial
    } else g.drawImage(drawLabel(info), 0, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toCanvas = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * SIZE, y: ((e.clientY - r.top) / r.height) * SIZE }
  }

  const stroke = (a: { x: number; y: number }, b: { x: number; y: number }, pressure: number) => {
    const g = ctx()
    g.save()
    g.beginPath()
    g.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, Math.PI * 2)
    g.clip()
    g.globalCompositeOperation = 'source-over'
    g.strokeStyle = tool === 'eraser' ? '#f4f1ea' : color
    g.lineWidth = size * (0.5 + pressure)
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.beginPath()
    g.moveTo(a.x, a.y)
    g.lineTo(b.x, b.y)
    g.stroke()
    g.restore()
  }

  const fill = () => {
    snapshot()
    const g = ctx()
    g.fillStyle = color
    g.fillRect(0, 0, SIZE, SIZE)
  }

  const stamp = (p: { x: number; y: number }) => {
    snapshot()
    const g = ctx()
    g.fillStyle = color
    g.font = `800 ${size * 2.4 + 24}px "Archivo", "Helvetica Neue", sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text.toUpperCase(), p.x, p.y)
  }

  const undo = () => {
    const prev = history.current.pop()
    if (prev) ctx().putImageData(prev, 0, 0)
  }

  // ⌘Z / Ctrl+Z
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
        e.preventDefault()
        undo()
      }
      if (e.key === 'Escape') onClose()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  })

  return (
    <section ref={root} aria-label={`Cover for ${info.name}`} className="scroll-mt-6 grid gap-x-8 gap-y-6 border-t border-ink pt-5 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <Fig n="07">cover · {info.name}</Fig>
        <div className="relative mx-auto mt-4 aspect-square w-full max-w-[560px]">
          <canvas
            ref={canvas}
            width={SIZE}
            height={SIZE}
            className={cx('h-full w-full touch-none rounded-full shadow-[0_10px_30px_-10px_rgb(0_0_0/0.45)]', tool === 'text' || tool === 'fill' ? 'cursor-copy' : 'cursor-crosshair')}
            aria-label="Drawing surface"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              const p = toCanvas(e)
              if (tool === 'fill') return fill()
              if (tool === 'text') return stamp(p)
              snapshot()
              last.current = p
              stroke(p, p, e.pressure || 0.5)
            }}
            onPointerMove={(e) => {
              if (!last.current) return
              // use every coalesced sample so fast strokes stay smooth
              const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]
              for (const ev of events) {
                const p = toCanvas(ev as unknown as React.PointerEvent)
                stroke(last.current, p, ev.pressure || 0.5)
                last.current = p
              }
            }}
            onPointerUp={() => {
              last.current = null
            }}
          />
          {/* guides: the clear hub doesn't print */}
          <div className="pointer-events-none absolute rounded-full border-2 border-dashed border-white/80 mix-blend-difference" style={{ inset: `${50 - HUB * 50}%` }} />
          <div className="pointer-events-none absolute rounded-full bg-ground shadow-[inset_0_1px_3px_rgb(0_0_0/0.4)]" style={{ inset: `${50 - 0.16 * 50}%` }} />
        </div>
        <p className="label mt-3 text-center">the dashed ring is the clear hub · it won't print</p>
      </div>

      <div className="lg:col-span-5">
        <Fig n="08">tools</Fig>
        <div className="mt-3 flex flex-wrap gap-2">
          {(['brush', 'eraser', 'fill', 'text'] as Tool[]).map((t) => (
            <Key key={t} pressed={tool === t} onClick={() => setTool(t)}>
              {t}
            </Key>
          ))}
        </div>

        <p className="label mt-6">colour</p>
        <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
          {COLORS.map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={color === c}
              aria-label={c}
              onClick={() => setColor(c)}
              className={cx('key size-11 border border-ink', color === c && 'outline outline-2 outline-offset-2 outline-ink')}
              style={{ background: c }}
            />
          ))}
          <label className="key grid size-11 cursor-pointer place-items-center border border-dashed border-ink text-[11px]" title="Any colour">
            +
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="sr-only" aria-label="Pick any colour" />
          </label>
        </div>

        <p className="label mt-6">size</p>
        <div className="mt-2 flex gap-2">
          {SIZES.map((s) => (
            <Key key={s.name} pressed={size === s.px} onClick={() => setSize(s.px)}>
              {s.name}
            </Key>
          ))}
        </div>

        {tool === 'text' && (
          <label className="mt-6 block">
            <span className="label">text · tap the disc to place it</span>
            <input value={text} onChange={(e) => setText(e.target.value)} className="mt-2 min-h-11 w-full border border-ink bg-panel px-3 text-[14px] uppercase" />
          </label>
        )}

        <div className="mt-8 flex flex-wrap gap-2 border-t border-ink pt-4">
          <Key onClick={undo}>undo</Key>
          <Key
            onClick={() => {
              snapshot()
              ctx().drawImage(drawLabel(info), 0, 0)
            }}
          >
            reset to style
          </Key>
          <Key
            onClick={() => {
              snapshot()
              const g = ctx()
              g.fillStyle = '#f4f1ea'
              g.fillRect(0, 0, SIZE, SIZE)
            }}
          >
            blank
          </Key>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Key signal onClick={() => onSave(canvas.current!.toDataURL('image/png'))}>
            save cover
          </Key>
          {initial && <Key onClick={() => onSave(null)}>remove custom cover</Key>}
          <Key onClick={onClose}>close</Key>
        </div>
      </div>
    </section>
  )
}

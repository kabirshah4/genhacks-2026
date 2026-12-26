// After a hum is heard: choose what kind of beat it becomes. Tapping a genre plays a few
// seconds of your tune in it; "burn" makes the disc.

import { useEffect, useRef, useState } from 'react'
import { Band } from '@/audio/band.ts'
import { getSession } from '@/audio/shared.ts'
import { STYLES, bpmFor, type StyleId } from '@/engine/styles.ts'
import type { HeardHum } from '@/store/burn.ts'
import { BARS, discMusic, madeOn } from '@/store/music.ts'
import { Fig, Key, cx } from './parts.tsx'

const PREVIEW_BARS = 2

const previewSeconds = (bpm: number) => (PREVIEW_BARS * 4 * 60) / bpm

export function GenrePicker({ hum, initial, onBurn, onCancel }: { hum: HeardHum; initial?: StyleId; onBurn: (style: StyleId, bpm: number) => void; onCancel: () => void }) {
  const [chosen, setChosen] = useState<StyleId>(initial ?? 'lofi')
  const [previewing, setPreviewing] = useState<{ style: StyleId; n: number } | null>(null)
  const band = useRef<Band | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const token = useRef(0)
  const cards = useRef<Partial<Record<StyleId, HTMLButtonElement | null>>>({})

  const stopPreview = () => {
    token.current++
    clearTimeout(timer.current)
    band.current?.dispose()
    band.current = null
    setPreviewing(null)
  }
  useEffect(() => () => stopPreview(), [])
  useEffect(() => cards.current[initial ?? 'lofi']?.focus(), []) // on open only

  const preview = async (style: StyleId) => {
    stopPreview()
    setChosen(style)
    const mine = token.current
    setPreviewing({ style, n: mine })
    await getSession()
    const bpm = bpmFor(style, hum.bpm)
    const disc = { id: 'preview', title: hum.title, style, bpm, seed: hum.seed, melody: hum.melody, playlists: [], createdAt: hum.heardAt }
    const b = await Band.create(style)
    if (mine !== token.current) return b.dispose() // another genre was tapped while this one loaded
    band.current = b
    b.startLoop(discMusic(disc).parts, { bpm, bars: BARS })
    timer.current = setTimeout(stopPreview, previewSeconds(bpm) * 1000 + 150)
  }
  const burn = (style = chosen) => {
    stopPreview()
    onBurn(style, bpmFor(style, hum.bpm))
  }

  // 1–7 preview a genre, Enter burns the chosen one, Esc closes.
  // Focus follows the number keys, so Enter on the chosen card burns it instead of replaying it.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keys.current = (e: KeyboardEvent) => {
      const n = Number(e.key)
      if (n >= 1 && n <= STYLES.length) {
        const { id } = STYLES[n - 1]
        cards.current[id]?.focus()
        void preview(id)
      } else if (e.key === 'Escape') {
        stopPreview()
        onCancel()
      } else if (e.key === 'Enter' && (!(e.target instanceof HTMLButtonElement) || e.target === cards.current[chosen])) {
        e.preventDefault() // don't also click the card
        burn()
      }
    }
  })
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  const name = STYLES.find((s) => s.id === chosen)!.name
  return (
    <div className="fixed inset-0 z-20 grid place-items-center overflow-y-auto bg-ground/85 p-4 backdrop-blur-[2px]">
      <section role="dialog" aria-modal="true" aria-labelledby="genre-title" className="w-full max-w-[1120px] border border-ink bg-ground p-5 sm:p-7">
        <Fig n="10">
          hum heard · {hum.melody.length} notes · {hum.keyName} · hummed at {hum.bpm} bpm · {madeOn(hum.heardAt, true)}
        </Fig>
        <h2 id="genre-title" className="display mt-3 text-[40px] sm:text-[72px]">
          pick a genre for “{hum.title}”
        </h2>
        <p className="mt-3 max-w-prose text-[13px] normal-case text-ink-2 sm:text-[14px]">
          Tap a genre to hear a few seconds of your tune in it. When one sounds right, burn it to a disc. You can change the genre later in the Studio.
        </p>

        <div className="mt-5 grid grid-cols-2 gap-2 sm:mt-6 sm:gap-3 lg:grid-cols-4" role="radiogroup" aria-label="Genre">
          {STYLES.map((s, i) => {
            const bpm = bpmFor(s.id, hum.bpm)
            const on = chosen === s.id
            const live = previewing?.style === s.id
            return (
              <button
                key={s.id}
                ref={(el) => {
                  cards.current[s.id] = el
                }}
                role="radio"
                aria-checked={on}
                data-tip={live ? 'Playing a preview · tap again to replay' : `Hear your tune as ${s.name}`}
                onClick={() => void preview(s.id)}
                className={cx('key relative flex min-h-32 flex-col items-start overflow-hidden border border-ink p-3 text-left sm:min-h-36 sm:p-4', on ? 'bg-ink text-ground' : 'bg-panel hover:bg-white')}
              >
                <span className={cx('label', on && '!text-ground/60')}>
                  {String(i + 1).padStart(2, '0')} · {live ? '▶ playing' : 'tap to hear'}
                </span>
                <span className="display mt-2 text-[30px] sm:text-[40px]">{s.name}</span>
                <span className={cx('mt-2 text-[12px] normal-case sm:text-[13px]', on ? 'text-ground/80' : 'text-ink-2')}>{s.blurb}</span>
                <span className={cx('label mt-auto pt-3', on && '!text-ground/60')}>
                  {bpm} bpm{bpm !== hum.bpm ? ` · ${bpm > hum.bpm ? 'faster' : 'slower'} than you hummed` : ''}
                </span>
                {live && (
                  <span
                    key={previewing.n}
                    aria-hidden
                    className="preview-fill absolute inset-x-0 bottom-0 h-1 origin-left bg-signal"
                    style={{ animationDuration: `${previewSeconds(bpm)}s` }}
                  />
                )}
              </button>
            )
          })}
        </div>

        <div className="sticky bottom-0 -mx-5 mt-6 flex flex-wrap items-center gap-2 sm:gap-3 border-t border-ink bg-ground px-5 py-4 sm:static sm:mx-0 sm:px-0 sm:pb-0 sm:pt-5">
          <Key signal onClick={() => burn()} tip={`Make the disc as ${name}`}>
            ● burn as {name}
          </Key>
          {/* on phones, tapping the card again does the same */}
          <span className="hidden sm:contents">
            <Key onClick={previewing ? stopPreview : () => void preview(chosen)} tip={previewing ? 'Stop the preview' : `Hear ${name} again`}>
              {previewing ? '■ stop' : '▶ hear it'}
            </Key>
          </span>
          <Key
            onClick={() => {
              stopPreview()
              onCancel()
            }}
            tip="Close without a disc · your hum stays in Audio"
          >
            not now
          </Key>
          <p className="label ml-auto hidden md:block">1–7 hear · enter burn · esc close · your hum is already saved in audio</p>
        </div>
      </section>
    </div>
  )
}

// Hover help for every control: after 0.5 s of hover (or keyboard focus) a short line
// says what the thing does. One listener for the whole app, so new buttons get it for free.
// Text comes from `data-tip` if a control sets one, otherwise from the TIPS table below,
// matched against the control's label.

import { useEffect, useRef, useState } from 'react'

const DELAY = 500
const CONTROL = 'button, a[href], input:not([type="file"]):not([type="hidden"]), select, textarea, [role="slider"], [role="switch"], [role="tab"], [data-tip]'

// [label pattern, explanation]. First match wins. Labels are aria-label or visible text.
const TIPS: Array<[RegExp, string | ((m: RegExpMatchArray) => string)]> = [
  // tabs
  [/^0?1\s*player$/i, 'Drop a disc in the machine and play it'],
  [/^0?2\s*crate$/i, 'All your discs, sorted into playlists'],
  [/^0?3\s*(recordings|audio)$/i, 'Your raw hums and beatbox takes'],
  [/^0?4\s*studio$/i, 'Change a beat: style, groove, parts'],
  [/^0?5\s*friends$/i, 'Make one beat together, a part each'],
  [/^settings$/i, 'Mic, sound and app settings'],
  // player
  [/^previous page$/i, 'Show the previous page of discs'],
  [/^next page$/i, 'Show the next page of discs'],
  [/^\d+\.\s*(.+?),\s*([\w -]+),\s*(\d+) BPM$/i, (m) => `Load “${m[1]}” (${m[2]}, ${m[3]} BPM) into the machine`],
  [/hum a new disc/i, 'Record a hum and turn it into a new disc'],
  [/sample hum/i, 'No mic? Try it with a built-in hum'],
  // crate
  [/^all discs/i, 'Show every disc you have'],
  [/^delete playlist (.+)$/i, (m) => `Delete the “${m[1]}” playlist (discs stay)`],
  [/^new playlist name$/i, 'Name a new playlist'],
  [/^\+\s*add$/i, 'Create the playlist'],
  [/^edit (.+)$/i, (m) => `Rename “${m[1]}” or change its cover`],
  // recordings
  [/^play (.+)$/i, (m) => `Listen to “${m[1]}”`],
  [/^take name$/i, 'Rename this take'],
  [/^delete (take.*)$/i, (m) => `Delete “${m[1]}”`],
  [/record a hum/i, 'Start recording from your mic'],
  [/^import file$/i, 'Use an audio file instead of the mic'],
  [/^beatbox$/i, 'Beatbox a drum part with your mouth'],
  [/^(hum )?bass$/i, 'Hum a bass line'],
  // studio
  [/^play$/i, 'Play / stop this beat'],
  [/^lo-?fi$/i, 'Lo-fi: soft, dusty, Rhodes keys'],
  [/^trap$/i, 'Trap: 808s, rolling hats, bells'],
  [/^boom ?bap$/i, 'Boom bap: punchy 90s drums, horns'],
  [/^new groove$/i, 'Pick a different drum pattern'],
  [/^export midi$/i, 'Download the notes as a MIDI file for other apps'],
  [/^re-?hum$/i, 'Hum the melody again'],
  // friends
  [/^nickname$/i, 'What friends see you as'],
  [/^start a room$/i, 'Make a room and get a 4-letter code to share'],
  [/^room code$/i, 'Type a friend’s 4-letter code'],
  [/^join$/i, 'Join that room'],
]

// faders (only for role=slider, so a "bass" button doesn't read as a volume knob)
const SLIDER_TIPS: Array<[RegExp, string]> = [
  [/^bpm$/i, 'Tempo: how fast the beat goes'],
  [/^speed$/i, 'Tape speed: faster also raises the pitch'],
  [/^pitch$/i, 'Move the whole song up or down in key'],
  [/^swing$/i, 'How much the off-beats lean back'],
  [/^drums$/i, 'Drum volume'],
  [/^bass$/i, 'Bass volume'],
  [/^keys$/i, 'Chord volume'],
  [/^tune$/i, 'Your melody’s volume'],
  [/^tone$/i, 'Darker ← → brighter'],
  [/^space$/i, 'How much room echo (reverb)'],
]

const labelOf = (el: Element) =>
  (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || '').trim().replace(/\s+/g, ' ')

export function tipFor(el: Element): string | null {
  if (el.hasAttribute('data-notip')) return null // the control explains itself on hover
  const own = el.getAttribute('data-tip')
  if (own) return own
  const label = labelOf(el)
  if (el.getAttribute('role') === 'slider') return SLIDER_TIPS.find(([re]) => re.test(label))?.[1] ?? null
  for (const [re, text] of TIPS) {
    const m = label.match(re)
    if (m) return typeof text === 'string' ? text : text(m)
  }
  return null
}

/** For things that aren't DOM elements (the 3D machine): show a tip at a screen point after the usual delay. */
export function tipAt(text: string | null, x = 0, y = 0) {
  dispatchEvent(new CustomEvent('murmur-tip', { detail: text ? { text, x, y } : null }))
}

type Shown = { text: string; x: number; y: number; below: boolean }

export function Tooltips() {
  const [tip, setTip] = useState<Shown | null>(null)
  const timer = useRef<number>(0)
  const target = useRef<Element | null>(null)

  useEffect(() => {
    const hide = () => {
      clearTimeout(timer.current)
      target.current = null
      setTip(null)
    }
    const arm = (el: Element) => {
      if (el === target.current) return
      hide()
      const text = tipFor(el)
      if (!text) return
      target.current = el
      timer.current = window.setTimeout(() => {
        if (!el.isConnected) return
        const r = el.getBoundingClientRect()
        const below = r.top < 56
        setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below })
      }, DELAY)
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      const el = (e.target as Element).closest?.(CONTROL)
      if (el) arm(el)
      else if (target.current) hide()
      // (the 3D canvas manages its own tips through tipAt)
    }
    const focus = (e: FocusEvent) => {
      const el = (e.target as Element).closest?.(CONTROL)
      if (el && (el as HTMLElement).matches(':focus-visible')) arm(el)
    }
    // 3D tips: same delay, placed above the pointer
    let lastKey = ''
    const ext = (e: Event) => {
      const d = (e as CustomEvent<{ text: string; x: number; y: number } | null>).detail
      if (!d) {
        lastKey = ''
        if (!target.current) hide()
        return
      }
      if (d.text === lastKey) return
      hide()
      lastKey = d.text
      timer.current = window.setTimeout(() => setTip({ text: d.text, x: d.x, y: d.y - 18, below: d.y < 70 }), DELAY)
    }
    addEventListener('murmur-tip', ext)
    addEventListener('pointerover', over)
    addEventListener('focusin', focus)
    addEventListener('focusout', hide)
    addEventListener('pointerdown', hide, true)
    addEventListener('keydown', hide, true)
    addEventListener('scroll', hide, true)
    addEventListener('blur', hide)
    return () => {
      hide()
      removeEventListener('murmur-tip', ext)
      removeEventListener('pointerover', over)
      removeEventListener('focusin', focus)
      removeEventListener('focusout', hide)
      removeEventListener('pointerdown', hide, true)
      removeEventListener('keydown', hide, true)
      removeEventListener('scroll', hide, true)
      removeEventListener('blur', hide)
    }
  }, [])

  if (!tip) return null
  // keep the bubble on screen horizontally
  const x = Math.min(Math.max(tip.x, 120), innerWidth - 120)
  return (
    <div
      role="tooltip"
      className="tip pointer-events-none fixed z-50 max-w-[240px] border border-ink bg-ink px-2.5 py-1.5 text-[11px] leading-snug text-ground"
      style={{ left: x, top: tip.y, transform: `translate(-50%, ${tip.below ? '0' : '-100%'})` }}
    >
      {tip.text}
    </div>
  )
}

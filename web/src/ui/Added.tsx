// The "added" moment: when a new disc is burned, a card stamps in at the top right
// with the disc spinning into place, so it's obvious the disc landed in your crate.
// The crate also marks it "new" for a minute.

import { useEffect, useState } from 'react'
import { clearAdded, useLibrary } from '@/store/library.ts'
import { deckDisc, styleName } from '@/store/music.ts'
import { DiscArt } from './parts.tsx'

const SHOW_MS = 4200
const NEW_FOR_MS = 60_000

export function AddedBanner() {
  const lib = useLibrary()
  const [shown, setShown] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const added = lib.added
  const disc = added ? lib.discs.find((d) => d.id === added.id) : undefined

  useEffect(() => {
    if (!added) return
    setShown(added.id)
    setLeaving(false)
    const out = setTimeout(() => setLeaving(true), SHOW_MS)
    const gone = setTimeout(() => setShown(null), SHOW_MS + 350)
    const forget = setTimeout(clearAdded, NEW_FOR_MS)
    return () => {
      clearTimeout(out)
      clearTimeout(gone)
      clearTimeout(forget)
    }
  }, [added])

  if (!disc || shown !== disc.id) return null
  const info = deckDisc(disc)
  return (
    <div role="status" className={`added-card fixed right-4 top-4 z-50 flex w-[300px] items-center gap-4 border border-ink bg-panel p-3 pr-4 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.45)] sm:right-9 sm:top-9 ${leaving ? 'added-out' : ''}`}>
      <div className="added-spin w-[72px] shrink-0">
        <DiscArt info={info} size="fill" className="w-full" />
      </div>
      <div className="min-w-0">
        <p className="label text-signal">disc added</p>
        <p className="display added-stamp mt-1 truncate text-[30px]">{disc.title}</p>
        <p className="label mt-1">
          {styleName(disc.style)} · {disc.bpm} bpm · {info.keyName}
        </p>
        <p className="label mt-0.5 text-ink-3">in your crate</p>
      </div>
    </div>
  )
}

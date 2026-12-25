// HB-1 shell: title, numbered tab strip (desktop) / bottom tab bar (phone), and the screens.
// Phase 1 look test: screens show sample content; the engine and audio get wired in Phase 3.

import { useEffect, useState, type KeyboardEvent } from 'react'
import { CrateScreen, PlayerScreen, RecordingsScreen, SettingsScreen, StudioScreen } from '@/ui/screens.tsx'
import { FriendsScreen } from '@/ui/friends.tsx'
import { cx } from '@/ui/parts.tsx'
import { Tooltips } from '@/ui/Tooltip.tsx'
import { Intro } from '@/ui/Intro.tsx'
import { AddedBanner } from '@/ui/Added.tsx'
import { loadLibrary } from '@/store/library.ts'
import { starterDiscs } from '@/store/music.ts'

void loadLibrary(starterDiscs) // open the saved library as early as possible

const TABS = [
  { id: 'player', n: '01', name: 'Player', Screen: PlayerScreen },
  { id: 'crate', n: '02', name: 'Crate', Screen: CrateScreen },
  { id: 'recordings', n: '03', name: 'Recordings', short: 'Audio', Screen: RecordingsScreen },
  { id: 'studio', n: '04', name: 'Studio', Screen: StudioScreen },
  { id: 'friends', n: '05', name: 'Friends', Screen: FriendsScreen },
] as const
const SETTINGS = { id: 'settings', n: '⚙', name: 'Settings', Screen: SettingsScreen }
type TabId = (typeof TABS)[number]['id'] | 'settings'

const fromHash = (): TabId => {
  const h = location.hash.replace('#/', '').split('?')[0]
  return ([...TABS.map((t) => t.id), 'settings'] as string[]).includes(h) ? (h as TabId) : 'player'
}

export default function App() {
  const [tab, setTab] = useState<TabId>(fromHash)
  useEffect(() => {
    const on = () => setTab(fromHash())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  const go = (id: TabId) => {
    location.hash = `/${id}`
  }
  const current = tab === 'settings' ? SETTINGS : TABS.find((t) => t.id === tab)!

  // Arrow keys move between tabs (WAI-ARIA tabs pattern)
  const onKey = (e: KeyboardEvent) => {
    const ids = TABS.map((t) => t.id) as TabId[]
    const i = ids.indexOf(tab)
    if (e.key === 'ArrowRight') go(ids[(i + 1) % ids.length])
    if (e.key === 'ArrowLeft') go(ids[(i - 1 + ids.length) % ids.length])
  }

  return (
    <div className="relative min-h-dvh">
      {/* raw page: the 12-column grid stays visible */}
      <div className="pointer-events-none fixed inset-0 mx-auto grid max-w-[1440px] grid-cols-12 px-4 sm:px-9" aria-hidden>
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="border-r border-dashed border-black/[0.06] first:border-l" />
        ))}
      </div>

      <div className="relative mx-auto max-w-[1440px] px-4 pb-28 pt-6 sm:px-9 sm:pb-16 sm:pt-9">
        <header className="flex items-end justify-between gap-4">
          <h1 className="display text-[56px] sm:text-[104px]">HB-1</h1>
          <div className="mb-2 hidden text-right sm:block">
            <p className="label">murmur · hum-to-beat machine</p>
            <p className="label text-ink-3">hum it, hear it as a beat</p>
          </div>
        </header>

        <nav className="mt-5 hidden border border-ink sm:flex" role="tablist" aria-label="Sections" onKeyDown={onKey}>
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => go(t.id)}
              className={cx('key flex min-h-11 flex-1 items-center gap-3 border-r border-ink px-4 text-left', tab === t.id ? 'bg-ink text-ground' : 'hover:bg-panel')}
            >
              <span className={cx('text-[11px] tabular-nums', tab === t.id ? 'text-signal' : 'text-ink-3')}>{t.n}</span>
              <span className="text-[11px] font-medium uppercase tracking-[0.14em]">{t.name}</span>
            </button>
          ))}
          <div className="flex-[1.2] border-r border-ink" />
          <button
            onClick={() => go('settings')}
            aria-pressed={tab === 'settings'}
            className={cx('key flex min-h-11 items-center gap-2 px-4', tab === 'settings' ? 'bg-ink text-ground' : 'hover:bg-panel')}
          >
            <span className="text-[11px] font-medium uppercase tracking-[0.14em]">Settings</span>
          </button>
        </nav>

        <main className="mt-6 sm:mt-8" role="tabpanel" aria-label={current.name}>
          <current.Screen />
        </main>
      </div>

      <Tooltips />
      <Intro />
      <AddedBanner />

      {/* phone: bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-10 flex border-t border-ink bg-ground pb-[env(safe-area-inset-bottom)] sm:hidden" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => go(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={cx('key flex min-h-16 flex-1 flex-col items-center justify-center gap-1 border-r border-ink last:border-r-0', tab === t.id ? 'bg-ink text-ground' : '')}
          >
            <span className={cx('text-[10px] tabular-nums', tab === t.id ? 'text-signal' : 'text-ink-3')}>{t.n}</span>
            <span className="text-[10px] font-medium uppercase tracking-[0.12em]">{'short' in t ? t.short : t.name}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

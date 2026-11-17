// Settings → account: log in or sign up, then back up / restore your discs.

import { useEffect, useState, type FormEvent } from 'react'
import { backUpDiscs, logIn, logOut, refreshAccount, restoreDiscs, signUp, useAccount } from '@/store/account.ts'
import { Key, cx } from './parts.tsx'

const field = 'mt-2 min-h-12 w-full border border-ink bg-panel px-3 text-[15px]'

export function AccountPanel() {
  const user = useAccount()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)

  useEffect(() => {
    void refreshAccount()
  }, [])

  const run = async (job: () => Promise<string | void>) => {
    if (busy) return
    setBusy(true)
    setMsg(null)
    try {
      const text = await job()
      if (text) setMsg({ text })
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : 'something went wrong',
        bad: true,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-10" aria-labelledby="account-title">
      <h2 id="account-title" className="label">
        account
      </h2>
      <div className="mt-3 border-t border-ink pt-5">
        {user ? (
          <div className="space-y-5">
            <div>
              <p className="display text-[40px] leading-none">{user.name}</p>
              <p className="mt-1 text-[14px] text-ink-2">{user.email}</p>
            </div>
            <p className="max-w-prose text-[14px] text-ink-2">
              Back up keeps a copy of your discs (just the notes, never your recordings) on the Murmur server, so you can get them back on another browser.
            </p>
            <div className="flex flex-wrap gap-2">
              <Key
                signal
                onClick={() =>
                  run(async () => {
                    const { saved, failed } = await backUpDiscs()
                    if (!saved && !failed) return 'no discs of your own yet, burn one first'
                    return `backed up ${saved} disc${saved === 1 ? '' : 's'}${failed ? ` · ${failed} didn't fit (cover art too big?)` : ''}`
                  })
                }
              >
                back up my discs
              </Key>
              <Key onClick={() => run(async () => `brought back ${await restoreDiscs()} disc(s) into your crate`)}>restore my discs</Key>
              <Key onClick={() => run(async () => void (await logOut()))}>log out</Key>
            </div>
          </div>
        ) : (
          <SignInForm busy={busy} run={run} />
        )}
        {busy && <p className="label mt-4">working…</p>}
        {msg && (
          <p role={msg.bad ? 'alert' : 'status'} className={cx('label mt-4', msg.bad && 'text-signal')}>
            {msg.text}
          </p>
        )}
      </div>
    </section>
  )
}

function SignInForm({ busy, run }: { busy: boolean; run: (job: () => Promise<string | void>) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    run(async () => {
      if (mode === 'signup') await signUp(email, password, name)
      else await logIn(email, password)
      setPassword('')
    })
  }

  return (
    <div className="max-w-[420px] space-y-4">
      {/* outside the form: a Key is a plain <button>, which would submit it */}
      <div className="flex gap-2" role="group" aria-label="Log in or sign up">
        <Key pressed={mode === 'login'} onClick={() => setMode('login')}>
          log in
        </Key>
        <Key pressed={mode === 'signup'} onClick={() => setMode('signup')}>
          sign up
        </Key>
      </div>
      <form onSubmit={submit} className="space-y-4">
        {mode === 'signup' && (
          <label className="block">
            <span className="label">name</span>
            <input value={name} onChange={(e) => setName(e.target.value.slice(0, 24))} placeholder="what friends call you" autoComplete="nickname" className={field} />
          </label>
        )}
        <label className="block">
          <span className="label">email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className={field} />
        </label>
        <label className="block">
          <span className="label">password</span>
          <input
            type="password"
            required
            minLength={mode === 'signup' ? 8 : undefined}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            placeholder={mode === 'signup' ? 'at least 8 characters' : undefined}
            className={field}
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="key inline-flex min-h-11 items-center justify-center border border-signal bg-signal px-3 text-[11px] font-medium uppercase tracking-[0.12em] text-white disabled:opacity-50"
        >
          {mode === 'signup' ? 'make my account' : 'log in'}
        </button>
      </form>
    </div>
  )
}

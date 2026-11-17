// Smoke test: starts `wrangler dev` on a spare port with a throwaway database, then walks through
// signup → login → me → discs → logout, the rate limit, bad inputs, and the old /rooms routes.
//
//   npm run smoke            (from server/)
//   BASE=http://127.0.0.1:8787 npm run smoke   (test a server you already started)

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = 8799
let BASE = process.env.BASE
let dev, dir

let passed = 0
const ok = (cond, what) => {
  if (!cond) throw new Error(`FAIL: ${what}`)
  passed++
  console.log(`  ✓ ${what}`)
}

async function api(method, path, { body, token, raw, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  })
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {}
  return { status: res.status, data, headers: res.headers }
}

async function startDev() {
  dir = mkdtempSync(join(tmpdir(), 'murmur-smoke-'))
  dev = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--persist-to', dir], { stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  dev.stdout.on('data', (d) => (log += d))
  dev.stderr.on('data', (d) => (log += d))
  BASE = `http://127.0.0.1:${PORT}`
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(BASE)).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('wrangler dev did not start:\n' + log)
}

const disc = {
  id: 'd_test1',
  title: '  my   first beat ',
  style: 'lofi',
  bpm: 85,
  seed: 3,
  melody: [
    { step: 0, length: 4, midi: 60, rawMidi: 60.2 },
    { step: 4, length: 2, midi: 62, rawMidi: 61.9 },
  ],
  drums: [{ step: 0, type: 'kick', velocity: 0.9 }],
  audio: 'should be dropped',
  createdAt: 1700000000000,
}

async function run() {
  if (!BASE) await startDev()
  console.log(`testing ${BASE}`)
  const email = `kid${Date.now()}@example.com`

  console.log('signup')
  let r = await api('POST', '/auth/signup', { body: { email: 'nope', password: 'longenough' } })
  ok(r.status === 400, 'bad email is rejected')
  r = await api('POST', '/auth/signup', { body: { email, password: 'short' } })
  ok(r.status === 400, 'short password is rejected')
  r = await api('POST', '/auth/signup', { raw: 'not json', headers: { 'content-type': 'application/json' } })
  ok(r.status === 400, 'broken JSON is rejected')
  r = await api('POST', '/auth/signup', { body: { email: email.toUpperCase(), password: 'hum-a-tune', name: 'Kabir' } })
  ok(r.status === 201 && r.data.token && r.data.user.email === email, 'signup works and lowercases the email')
  ok(!('pw' in r.data.user), 'no password hash comes back')
  const token1 = r.data.token
  r = await api('POST', '/auth/signup', { body: { email, password: 'hum-a-tune' } })
  ok(r.status === 409, 'same email twice is refused')

  console.log('login / me')
  r = await api('POST', '/auth/login', { body: { email, password: 'wrong-pass' } })
  ok(r.status === 401, 'wrong password is refused')
  r = await api('POST', '/auth/login', { body: { email: 'ghost@example.com', password: 'whatever1' } })
  ok(r.status === 401, 'unknown email gets the same answer')
  r = await api('POST', '/auth/login', { body: { email, password: 'hum-a-tune' } })
  ok(r.status === 200 && r.data.token && r.data.token !== token1, 'login works and gives a new token')
  const token = r.data.token
  r = await api('GET', '/auth/me', { token })
  ok(r.status === 200 && r.data.user.name === 'Kabir', 'me returns the user')
  r = await api('GET', '/auth/me')
  ok(r.status === 401, 'me without a token is 401')
  r = await api('GET', '/auth/me', { token: 'A'.repeat(43) })
  ok(r.status === 401, 'me with a made-up token is 401')

  console.log('discs')
  r = await api('GET', '/me/discs', { token })
  ok(r.status === 200 && r.data.discs.length === 0, 'starts with no discs')
  r = await api('PUT', '/me/discs/d_test1', { token, body: { disc } })
  ok(r.status === 200 && r.data.disc.title === 'my first beat', 'saving a disc works (title tidied)')
  ok(!('audio' in r.data.disc), 'unknown fields like audio are dropped')
  ok(r.data.disc.createdAt === disc.createdAt, 'createdAt is kept')
  r = await api('PUT', '/me/discs/d_test1', { token, body: { disc: { ...disc, title: 'renamed', createdAt: undefined } } })
  ok(r.status === 200 && r.data.disc.createdAt === disc.createdAt, 'updating keeps the original date')
  r = await api('PUT', '/me/discs/d_bad', { token, body: { disc: { ...disc, id: 'd_bad', melody: [{ step: 'x' }] } } })
  ok(r.status === 400, 'bad note data is rejected')
  r = await api('PUT', '/me/discs/d_bad', { token, body: { disc: { ...disc, id: 'd_bad', bpm: 9999 } } })
  ok(r.status === 400, 'silly bpm is rejected')
  r = await api('PUT', '/me/discs/d_x', { token, body: { disc } })
  ok(r.status === 400, 'disc id must match the URL')
  r = await api('PUT', '/me/discs/bad%20id', { token, body: { disc: { ...disc, id: undefined } } })
  ok(r.status === 400, 'weird disc ids are rejected')
  r = await api('PUT', '/me/discs/d_test1', { body: { disc } })
  ok(r.status === 401, 'saving needs a login')
  r = await api('GET', '/me/discs', { token })
  ok(r.status === 200 && r.data.discs.length === 1 && r.data.discs[0].title === 'renamed', 'list shows the saved disc')
  r = await api('GET', '/me/discs/d_test1', { token })
  ok(r.status === 200 && r.data.disc.melody.length === 2, 'get one disc')

  console.log('privacy between users')
  r = await api('POST', '/auth/signup', { body: { email: `other${Date.now()}@example.com`, password: 'another-one' } })
  const other = r.data.token
  r = await api('GET', '/me/discs', { token: other })
  ok(r.data.discs.length === 0, "another user can't see my discs")
  r = await api('DELETE', '/me/discs/d_test1', { token: other })
  r = await api('GET', '/me/discs/d_test1', { token })
  ok(r.status === 200, "another user can't delete my disc")

  console.log('delete / logout')
  r = await api('DELETE', '/me/discs/d_test1', { token })
  ok(r.status === 204, 'delete works')
  r = await api('GET', '/me/discs/d_test1', { token })
  ok(r.status === 404, 'deleted disc is gone')
  r = await api('POST', '/auth/logout', { token })
  ok(r.status === 204, 'logout works')
  r = await api('GET', '/auth/me', { token })
  ok(r.status === 401, 'token is dead after logout')
  r = await api('GET', '/auth/me', { token: token1 })
  ok(r.status === 200, 'the other session still works')

  console.log('rate limit')
  let last
  for (let i = 0; i < 10; i++) last = await api('POST', '/auth/login', { body: { email, password: 'wrong-again' } })
  ok(last.status === 429, 'too many wrong passwords → 429')
  r = await api('POST', '/auth/login', { body: { email, password: 'hum-a-tune' } })
  ok(r.status === 429, 'even the right password waits while locked')

  console.log('cors + rooms still work')
  r = await api('OPTIONS', '/auth/login', { headers: { origin: 'http://localhost:5173' } })
  ok((r.headers.get('access-control-allow-headers') ?? '').includes('authorization'), 'CORS allows the Authorization header')
  r = await api('POST', '/rooms')
  ok(r.status === 200 && /^[A-Z]{4}$/.test(r.data.code), 'POST /rooms still makes a room')
  const code = r.data.code
  const state = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/rooms/${code}`)
    const t = setTimeout(() => reject(new Error('no room state')), 5000)
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name: 'tester' }))
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.t === 'state') {
        clearTimeout(t)
        ws.close()
        resolve(m.state)
      }
    }
    ws.onerror = () => reject(new Error('websocket error'))
  })
  ok(state.code === code && state.members.length === 1, 'joining a room over WebSocket still works')

  console.log(`\nall ${passed} checks passed`)
}

run()
  .catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
  .finally(() => {
    dev?.kill()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

# Murmur server

A Cloudflare Worker with two Durable Objects:

- **Room**: one per Friends room code (WebSockets, note data only).
- **Accounts**: one SQLite database holding users, login sessions and saved discs.

```bash
npm install
npm run dev        # http://127.0.0.1:8787
npm run smoke      # starts its own wrangler dev on :8799 with a throwaway database and tests everything
```

## Accounts API

Every error is `{ "error": "message you can show the user" }` with a matching status code.

| Method | Path | Body | Answer |
| --- | --- | --- | --- |
| POST | `/auth/signup` | `{ email, password, name? }` | `201 { user, token }` |
| POST | `/auth/login` | `{ email, password }` | `200 { user, token }` |
| POST | `/auth/logout` | (none) | `204` |
| GET | `/auth/me` | (none) | `200 { user }` |
| GET | `/me/discs` | (none) | `200 { discs }` (newest first) |
| GET | `/me/discs/:id` | (none) | `200 { disc }` |
| PUT | `/me/discs/:id` | `{ disc }` | `200 { disc }` (creates or replaces) |
| DELETE | `/me/discs/:id` | (none) | `204` |

`user` is `{ id, email, name, createdAt }`. Everything except signup and login needs
`Authorization: Bearer <token>`. A token lasts 30 days; a `401` means "log in again".

A saved disc keeps `id, title, style, bpm, seed, melody, bass?, drums?, art?, createdAt, updatedAt`.
Other fields (takes, playlists, audio) are dropped. Limits: 512 notes or hits per part,
cover art up to 300 KB (PNG/JPEG/WebP data URL), 300 discs per account.

Rules: email must look like an email, password 8 to 128 characters, name up to 24.
Too many attempts gives `429`: 10 signups per IP per hour, 30 logins per IP per 15 minutes,
and 8 wrong passwords per email per 15 minutes.

### Calling it from the web app

```ts
const API = import.meta.env.VITE_ROOMS_URL ?? 'http://127.0.0.1:8787'

async function call(method: string, path: string, body?: unknown) {
  const token = localStorage.getItem('murmur.token')
  const res = await fetch(API + path, {
    method,
    headers: {
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 401) localStorage.removeItem('murmur.token')
  const data = res.status === 204 ? null : await res.json()
  if (!res.ok) throw new Error(data?.error ?? 'request failed')
  return data
}

const { user, token } = await call('POST', '/auth/login', { email, password })
localStorage.setItem('murmur.token', token)
await call('PUT', `/me/discs/${disc.id}`, { disc })
const { discs } = await call('GET', '/me/discs')
```

### Why it's built this way

- **Email + password, hashed with PBKDF2-SHA256** (100,000 rounds, random salt per user). A magic
  link needs an email-sending service and a working inbox at demo time; a password works offline in
  `wrangler dev` and costs nothing.
- **Bearer token instead of a cookie.** The web app and this server are on different sites
  (even locally: `localhost:5173` and `127.0.0.1:8787`), and browsers block cross-site cookies more
  and more. A header always works, and another site can't make the browser send it, so there's no
  CSRF to defend against. The server stores only a SHA-256 of each token.
- **Durable Object SQLite instead of D1**: no database to create, nothing to log into, free tier.

# Ghost Band

Your friends' voices become a band: one beatboxes, one hums the bass, one hums the tune, and Ghost Band turns it into a real track.

Built for GenHacks Open 2026. Design doc: [docs/ghost-band-design.md](docs/ghost-band-design.md).

## Run it

```bash
cd web
npm install
npm run dev
```

Open the printed URL, allow the microphone and wear headphones.

## Test the engine (no browser or mic needed)

```bash
cd web
node scripts/test-engine.ts
node scripts/test-styles.ts
```

## Libraries and tools used
- React, Vite, TypeScript
- Tone.js (synths and playback)
- Built with Claude Code (Anthropic)

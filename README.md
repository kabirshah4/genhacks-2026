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

## How the beat gets made
- **Your hum** becomes notes, a key and chords.
- **Drum grooves** are learned from real drummers in the [Groove MIDI Dataset](https://magenta.tensorflow.org/datasets/groove) (Google Magenta, CC BY 4.0), using `scripts/train-grooves.py`. The script learns the most common hip-hop, soul and funk patterns, plus each hit's real velocity and microtiming.
- **Sounds** are real CC0 samples (see `web/public/samples/CREDITS.md`) plus Tone.js synths.
- **No commercial songs or producers' beats are used.**

To re-train the grooves:

```bash
python3 scripts/train-grooves.py /path/to/groove > src/engine/grooves.json
```

## Libraries, data and tools used
- React, Vite, TypeScript, Tailwind CSS
- UI: Magic UI (Ripple, Border Beam, Number Ticker), Kokonut UI (Detent Dial), Untitled UI React (Toggle, Badges, on React Aria), ThreeUI (DotMatrixBackground, three.js), anime.js (note entrance), Lucide icons, and a "Listening…" equalizer adapted from Uiverse.io by JkHuger (MIT)
- Fonts: Bricolage Grotesque, Instrument Sans, JetBrains Mono (Google Fonts)
- Tone.js (synths, samplers and playback)
- Groove MIDI Dataset: Google Magenta, CC BY 4.0
- Stargate sample pack and VCSL: CC0 samples
- Built with Claude Code (Anthropic)

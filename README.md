# Murmur

Got a tune stuck in your head? Hum it. Murmur turns your hum into a full beat, burns it to a disc, and plays it on the HB-1, a little 3D machine you can drop discs into. Make music with friends too: one beatboxes, one hums the bass, one hums the tune.

Built for GenHacks Open 2026. Design doc: [docs/ghost-band-design.md](docs/ghost-band-design.md).

## Run it

```bash
cd web
npm install
npm run dev
```

Open the printed URL, allow the microphone and wear headphones.

## Friends (multiplayer rooms)

Rooms run on Cloudflare: a Worker plus one Durable Object per room (`server/`). Only note data is shared, never audio.

```bash
cd server
npm install
npx wrangler dev        # local rooms server on http://127.0.0.1:8787
npx wrangler deploy     # deploy (needs a Cloudflare login), then set VITE_ROOMS_URL in web/.env
```

## Test the engine (no browser or mic needed)

```bash
cd web
node scripts/test-engine.ts
node scripts/test-styles.ts
```

## How the beat gets made
- **Your hum** becomes notes, a key and chords.
- **Drum grooves** are learned from real drummers in the [Groove MIDI Dataset](https://magenta.tensorflow.org/datasets/groove) (Google Magenta, CC BY 4.0), using `scripts/train-grooves.py`. The script learns the most common hip-hop, soul and funk patterns, plus each hit's real velocity and microtiming.
- **Hum → notes** settings are fitted to real people with `web/scripts/train-engine.ts`: 400 hums from [HumTrans](https://huggingface.co/datasets/dadinghh2/HumTrans) (CC BY-NC 4.0, sample fetched by `web/scripts/fetch-humtrans.py`) and 31 sung clips from [vocadito](https://zenodo.org/records/5557945) (CC BY 4.0). Scores are measured on people the search never heard. No dataset audio is in this repo.
- **Sounds** are real CC0 samples (see `web/public/samples/CREDITS.md`) plus Tone.js synths.
- **No commercial songs or producers' beats are used.**

To re-train the grooves:

```bash
python3 scripts/train-grooves.py /path/to/groove > src/engine/grooves.json
```

## Libraries, data and tools used
- React, Vite, TypeScript, Tailwind CSS
- UI: Apple-style system UI (system font, semantic light/dark colours, Motion springs), Untitled UI React toggles (React Aria), Iconoir icons, anime.js for the note entrance, and a "Listening" indicator adapted from Uiverse.io by JkHuger (MIT)
- Tone.js (synths, samplers and playback)
- Groove MIDI Dataset: Google Magenta, CC BY 4.0
- HumTrans: S. Liu et al. 2023, CC BY-NC 4.0 (non-commercial)
- vocadito: R. Bittner, K. Pasalo, J. J. Bosch, G. Meseguer-Brocal, D. Rubinstein, CC BY 4.0
- Stargate sample pack and VCSL: CC0 samples
- Built with Claude Code (Anthropic)

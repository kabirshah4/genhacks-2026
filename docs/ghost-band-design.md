# Ghost Band — Design Doc

**Hackathon:** GenHacks Open 2026 · **Deadline:** Dec 26, 2026, 12:00 AM ET (aim to submit Dec 24)
**Track:** Open
**Judging:** Impact / Technical / Creativity / Presentation, 25% each
**Team:** solo. Claude Code writes the code; you test, decide and present.
**Builds on:** [ghost-notes-design.md](ghost-notes-design.md) (the hum → notes engine is reused)

## One-line pitch

Your friends and their phones become a band: one beatboxes, one hums the bass, one hums the tune, and Ghost Band turns it into a real produced track.

## Update (Nov 16): hum → beat is now the core
- **One hum makes the whole beat.** Your tune sets the key and chords, and the chords drive the bass.
- **Drum patterns come from genre conventions.** In Trap and Boom Bap, extra kicks land on your melody's rhythm.
- **Styles:** Lo-fi, Trap and Boom Bap, each with its own instrument kit, swing and mix.
- **Band mode (friends replacing parts with their own beatbox or bass hum) is now an optional layer** on top of that, and it's still the differentiator for the demo.
- **Sound quality plan:**
  1. Synth kits now
  2. Royalty-free drum samples next
  3. MusicGen-melody "Produce it" for fully produced audio
- **We never train on commercial producers' beats.**

## Why this, not plain hum-to-song

There are dozens of single-person hum-to-music tools. Ghost Band is different in two ways:
- It's **multiplayer**.
- **Each part takes a different kind of input:** beatbox → drums, low hum → bass, hum → melody.

It demos better too: people laughing and jamming on camera beats one person humming at a laptop.

## The magic moment (first 15 seconds of the video)

1. Three friends scan a QR code on the host screen. Each phone gets a role: 🥁 Drums / 🎸 Bass / 🎤 Melody.
2. A shared count-in plays: "3, 2, 1…"
3. Each person records their part on their own phone, layer by layer.
4. The host screen plays it back as a real band, then "Produce it" turns it into a polished lo-fi, rock or trap track.

## Key design decision: layer by layer, not live

Syncing live audio across phones in real time is very hard (latency, clock drift). Instead, it works like a **loop station**:
- The host picks the tempo and length (e.g. 90 BPM, 4 bars).
- Players record **one at a time** while hearing the click track **and the parts already recorded**.
- Every recording is snapped to the shared beat grid, so phone latency doesn't matter.
- Order: drums → bass → melody (each part gives the next player something to play along to).

## Scope: one deep feature

### Core engine (~80% of the effort): three voice-to-instrument converters, all snapped to one grid
| Role | Input | How it's converted |
|---|---|---|
| 🥁 Drums | Beatbox ("boots-n-cats") | Detect each hit, then classify it as kick, snare or hi-hat. Start with a simple sound-shape rule (low and thumpy = kick, bright and short = hi-hat, noisy = snare); upgrade to a small classifier if needed. Snap hits to a 16th-note grid. |
| 🎸 Bass | Low hum | basic-pitch → notes, moved down an octave, snapped to the key and grid |
| 🎤 Melody | Hum | basic-pitch → notes, snapped to the key and grid (the Ghost Notes engine) |

Shared steps: detect the key from bass + melody (tonal.js), then add chords with the simple scoring loop from the Ghost Notes doc.

### Output: two tiers
- **Instant playback:** Tone.js plays all layers with real instrument samples, right away.
- **"Produce it":** the combined melody plus a style prompt goes to `facebook/musicgen-melody` on a Hugging Face Space, which returns a polished track. Use style prompts that describe a genre, never a specific artist.
- **Export:** MIDI per layer, plus the audio mix.

### Hardcoded / mocked (do not build)
- No accounts. Rooms are temporary and joined by QR code.
- Exactly 3 roles, one song length (4 or 8 bars), 3 styles.
- Pre-recorded demo layers as a fallback.

## Stack (proposed)
- **Web app:** Vite + React + TypeScript. It's phone-friendly, so there's no app to install.
- **Rooms:**
  - real-time room state (who's in, whose turn, uploaded layers)
  - Cloudflare Workers + Durable Objects, one object per room
  - Alternative: Supabase Realtime
- **Audio:** Web Audio API / MediaRecorder, with basic-pitch (TF.js) running on each phone.
- **Music:** tonal.js (theory), Tone.js (playback), abcjs (optional notation view).
- **Generation:** MusicGen-melody on a Hugging Face Space (ZeroGPU), or a paid endpoint while recording the demo.
- Keep a running list of every library, API and model used (the submission requires it).

## Training / data policy
- **Do not train on commercial songs.** That's a copyright risk, and the code repo will be public.
- Use genre prompts for style.
- If a custom sound is needed later, fine-tune on royalty-free / CC-licensed beat packs and credit them.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Beatbox classification is unreliable | Only 3 drum classes. Users can tap a hit to change its type. Snapping to the grid hides timing errors. |
| Phone mic quirks (iOS Safari permissions, auto gain) | Test on iPhone + Android in week 2. Show a "hold the phone closer" level meter. |
| Room sync bugs | Turn-based only. No simultaneous recording in v1. |
| Hugging Face GPU slow or out of quota | Cache produced tracks for demo sessions. Instant playback is always available. |

## Week-by-week plan

| Week | Dates | Goal | Done when |
|---|---|---|---|
| 1 | Nov 16–22 | Single-device prototype: record → melody notes + beatbox → drum hits, on a click grid | Your own hum and beatbox play back recognizably |
| 2 | Nov 23–29 | Bass role + all 3 layers on one device, Tone.js mix; phone mic testing | One person can build a 3-layer loop alone |
| 3 | Nov 30–Dec 6 | Multiplayer rooms (QR join, roles, turns, layer upload) | 3 phones build one song together |
| 4 | Dec 7–13 | "Produce it" with MusicGen + polish (animations, level meters, host screen visuals) | It looks and sounds good enough to film |
| 5 | Dec 14–20 | Deploy; jam sessions with friends (film them) | Real footage of people using it |
| — | Dec 21–24 | Make the repo public, video (≤3 min), Devpost page | **Submitted Dec 24** |

## 3-minute video outline
- **0:00–0:15:** hook. Three friends, three phones: beatbox, hum, hum → a full band.
- **0:15–1:30:** a full session: join by QR, record layers, instant playback, "Produce it" in two styles.
- **1:30–2:15:** how it works (the beatbox classifier, pitch tracking, the shared beat grid, MusicGen).
- **2:15–2:45:** impact: anyone can make music with friends, no instruments or skills needed. Show reactions.
- **2:45–3:00:** what's next (more roles, saving and sharing songs, classroom music lessons).

## Repo
- **GitHub:** private `kabirshah4/genhacks-2026` for now. **It must be made public before submitting.**

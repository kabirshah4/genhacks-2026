# Ghost Band UI plan: "hardware with discs"

**Status:** proposal only. Nothing is built yet; decide before any code.
**Direction from you:**
- Teenage Engineering style (TP-7 as the reference)
- 3D CDs
- avant-garde / brutalist / industrial (uberdesigner.ai as a reference)
- use the libraries you provided

**Not yet checked:** I haven't viewed the TP-7 page or uberdesigner.ai in this session; my attempt to read uberdesigner.ai was cut off. Everything below about those references comes from general knowledge of Teenage Engineering's style. I'll look at both properly before building.

---

## 1. The idea in one line

Ghost Band is a single, precise little machine on a page. You hum into it, it presses your tune onto CDs, you drop a disc in, and **the spinning disc is the control surface**, the way the TP-7's motorized reel is.

## 2. Concept

- **The device:** one object, shown like a product shot.
  - a machined, aluminium-feeling body
  - a disc well
  - a small LCD
  - a few hard-edged keys
  - one orange accent
- **The discs:** three CDs sit beside it (Lo-fi, Trap, Boom Bap).
  - Before you hum, they're blank silver CD-Rs.
  - Humming "presses" them: the labels print with your key, chords and BPM.
- **The disc as a reel**, borrowing from the TP-7:
  - while playing, the disc spins
  - grab it to scratch, scrub or slow it
  - flick it to nudge the tempo
  - hold it to stop it
- **The page is the manual.** Around the device, everything is laid out like a TE product page or spec sheet:
  - numbered figures ("fig. 01: disc well")
  - tiny technical labels and hairline rules
  - measurements and a parts list that's actually the liner notes (tracks, chords, credits)
  - That's where the brutalist / industrial voice lives: structure is exposed, not decorated.

## 3. Visual language

| | Choice | Why |
|---|---|---|
| Ground | Flat light grey (around `#e9e9e7`), no gradients | Product-shot neutrality; the object carries the colour |
| Ink | Near-black `#111`, one mid-grey for secondary text | Spec-sheet contrast |
| Accent | **One** signal orange (TE-like), used only for: record, play, the active disc, the LCD backlight | Restraint makes the orange mean "live" |
| Type | A condensed or monospaced grotesk for labels (all small, tracked, sometimes uppercase), one large display size for the product name and big numbers (BPM, bar counter) | Industrial labelling, and big numerals like instruments |
| Grid | Visible 12-column grid with hairline rules, intentionally off-centre compositions, figure numbers in the margins | Brutalist: show the structure |
| Shapes | Hard rectangles, 1px lines, perfect circles only for the disc, knobs and keys | Mechanical vocabulary |
| Imagery | No illustrations or gradients; the 3D device *is* the imagery, lit like studio photography | TE product pages |
| Motion | Mechanical, not bouncy: the lid snaps, the disc spins up and down with inertia, LCD digits tick | Machines have mass, not jelly |

Things to avoid: soft "AI" cards, glows, gradient text, emoji, uppercase step labels as decoration, and anything violet.

## 4. Layout

### Desktop (single screen, no scrolling for the core loop)

```
┌───────────────────────────────────────────────────────────────┐
│ GHOST BAND  —  HB-1 hum-to-beat machine            fig. 00    │  ← hairline header, model number
├──────────────┬────────────────────────────────────────────────┤
│ fig. 01      │                                                │
│ DISCS        │             [ 3D DEVICE, large ]               │
│ (3D discs,   │      disc well · LCD · keys · rec button        │
│  stacked)    │                                                │
│              │                                       fig. 02  │
├──────────────┴───────────┬────────────────────────────────────┤
│ 03 TEMPO  [ knob ] 085   │ 04 KEY  C MAJ   C–Dm–G–C           │  ← spec-sheet row: big numerals
├──────────────────────────┴────────────────────────────────────┤
│ 05 PARTS (liner notes): drums / bass / chords / tune grids    │  ← below the fold, expandable
└───────────────────────────────────────────────────────────────┘
```

### Phone
The device is on top and fills the width. The discs form a horizontal row above it, and you drag a disc down into the device. The spec rows stack beneath.

## 4b. Sections (tabs)

Wireframes: `docs/wireframes/t1.png`–`t4.png`, phone `tm.png`.

| Tab | What it's for |
|---|---|
| **01 Player** | The machine and the discs on the desk, plus an "up next" queue from the current playlist, tempo and key |
| **02 Crate** | Every disc you've burned, as a grid of real disc labels. Playlists on the left (All, Late, Gym…). Tap a disc to put it in the player; drag it onto a playlist; long-press to rename, re-burn as another style or delete |
| **03 Recordings** | Your raw audio: hums, beatbox and bass takes, each with a waveform. Burn a hum to a disc, or use a take as drums or bass. Import a file |
| **04 Studio** | Liner notes for the current disc: piano roll, drum step grid, bass, chords, new groove. Export WAV or MIDI, plus "Produce (AI)" for MusicGen later |
| Settings (corner) | Mic and latency calibration, credits |

- **Desktop:** numbered tab strip under the title; the active tab is inverted (black) with an orange number.
- **Phone:** the same four as a bottom bar.

**New engineering this needs:** the app currently holds one tune at a time. Tabs need saved data:
- recordings: the raw audio
- discs: the tune, style, seed and tempo
- playlists

All stored in the browser (IndexedDB), with nothing uploaded. That's about **+1.5 days**, plus about a day for the Crate and Recordings screens. The total becomes about 7–8 days, which still fits before Dec 24, but the AI "Produce" feature would move later.

## 5. Interactions

| Action | Gesture | Feedback |
|---|---|---|
| Hum | Press the device's round record key (or Space) | LCD counts in "4 3 2 1"; the live waveform shows on the LCD; the disc well glows orange while recording |
| Press discs | Automatic after a hum | Each label "prints" line by line, like a label printer |
| Choose a style | Drag a disc into the well, flick it toward the device, or tap it | Disc arcs in on a spring, drops, the lid snaps shut, spins up, music starts |
| Scrub / scratch | Grab the spinning disc and drag in a circle | Audio follows the disc (rate changes); release and it spins back up |
| Tempo | Kokonut **detent dial** styled as a machined knob; or flick the disc | LCD shows BPM in big digits |
| New groove | A hardware key labelled "SHUF" | Disc does a short skip; LCD "GROOVE 2/24" |
| Eject | Key or drag the disc out | Lid pops, disc rises, slides back to the stack |
| Keyboard | Space = record, 1/2/3 = discs, ←/→ = tempo, E = eject | Every gesture has a key, and a screen-reader label in the DOM |

## 6. How your libraries map onto it

| Library | Use | Notes |
|---|---|---|
| **three.js / React Three Fiber + drei** | The device and discs | Reuse from the stash: disc model (printed label, rainbow rim, clear hub), springs, drag/flick/insert/eject physics |
| **ThreeUI** | Possibly `DotMatrixBackground` for the LCD texture or a subtle ground | Only if it fits the brutalist feel; otherwise skip |
| **Kokonut UI** | `detent-dial` → tempo knob (restyled as metal) | Fits the hardware feel directly |
| **Magic UI** | Little: maybe `number-ticker` for the LCD digits | Most Magic UI effects are too glossy for this direction |
| **Untitled UI React** | Accessible primitives under the hood (toggles for mute, React Aria focus handling) | Restyled to look like hardware switches |
| **anime.js** | Label "printing", LCD digit ticks, figure-number reveals | Short, mechanical timelines |
| **Uiverse** | Pick one small CSS piece if it fits (e.g. a hardware-style switch) | Optional |
| **Iconoir** | Tiny technical icons in labels (eject, shuffle, mic) | Thin strokes match hairlines |
| **uberdesigner.ai** | Reference for the avant-garde / brutalist look | To review before building |
| **taste-skill, apple-design, emil-design-eng** | Rules: no AI-slop decoration; springs that can be interrupted and hand off velocity; press feedback; reduced motion | Already followed in the stashed physics |

## 7. What's reused vs. new

- **Reused as is:**
  - the engine: hum → notes, key, chords, three styles, learned grooves
  - audio: recording and instruments
  - samples, the sample hum and the tests
- **Reused from the stash:** the disc model, label printing, springs, and the drag/flick physics. The first render worked; see `.gstack/browse-reports/.../cd-inserted.png`.
- **New:**
  - the device model (machined body, disc well, LCD, keys)
  - the disc-as-reel scrubbing
  - the spec-sheet page layout
  - typography and tokens
  - the keyboard map
- **New audio work:** scrubbing needs playback rate to follow the disc. That means rendering the loop to an audio buffer once, then playing it with a variable rate. It's feasible, but it's the one technical risk (about 1 day).

## 8. Build phases (each ends with screenshots for you to approve)

1. **Look test, half a day:** a static layout with tokens, type and the grid, with the 3D device as a simple placeholder. You approve the style before anything else.
2. **Device model, 1 day:** body, well, lid, LCD and keys, all procedural (no downloads), with product-shot lighting. Discs come back from the stash.
3. **Core loop, 1 day:** hum → press labels → drag or tap a disc in → plays. Plus eject, keyboard map and the no-WebGL fallback.
4. **Disc as reel, 1 day:** scrub and scratch, flick to change tempo, hold to stop.
5. **Spec sheet, half a day:** tempo knob, key and chords readout, liner notes with editable parts, credits.
6. **Polish and QA, 1 day:** motion pass, reduced motion, phone layout, performance, screenshots at four widths.

That's about 5 days, which leaves room for MusicGen ("Produce it") and the demo video before Dec 24.

## 9. Risks

| Risk | Plan |
|---|---|
| Too close to Teenage Engineering's actual products | Borrow the *language* (machined, labelled, one accent), but no TE logo, model names, exact product shapes or their typeface. Our device has its own shape and name ("HB-1"). |
| 3D on low-end phones | Cap pixel ratio, pause rendering when the device is offscreen, keep a 2D fallback |
| Scrubbing audio quality | Pre-render the loop; if it sounds bad, fall back to "hold to stop / release to spin up" without pitch-scratch |
| Fonts | Use a free condensed or mono grotesk (e.g. a Google Fonts one), not TE's own typeface |

## Decided (Nov 16)
- **Machine:** B, the slim slab with the disc as a reel.
- **Style:** a mix: clean machine, raw page around it.
- **Disc scrubbing:** yes.
- **Theme:** light.
- **Tabs:** Player / Crate / Recordings / Studio (+ Settings).

## 10. Decisions for you (original list)

1. **Light or dark product shot?** TE pages are mostly light grey; dark would feel more like a club.
2. **How brutalist?** Pick one:
   - (a) clean TE spec sheet
   - (b) rawer: visible grid, oversized numerals, deliberately off-balance
   - (c) mix: clean device, raw page around it
3. **Disc as reel (scrubbing):** in or out? It's the most distinctive interaction, and also the riskiest day.
4. **Device form:** a square portable (like the earlier player), a slim TP-7-like slab with the disc partly sticking out, or a top-loading box with a window?
5. **Keep the liner-notes editing** (drum grid etc.) or hide all editing for a pure "hum → disc → play" experience?

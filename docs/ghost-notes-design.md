# Ghost Notes — Design Doc

**Hackathon:** GenHacks Open 2026 · **Deadline:** Dec 26, 2026, 12:00 AM ET (aim to submit Dec 24)
**Track:** Open
**Judging:** Impact / Technical / Creativity / Presentation, 25% each

## One-line pitch

Hum a melody, and Ghost Notes turns it into sheet music plus a full backing track in any style.

## The problem

Everyone has melodies stuck in their head, but almost nobody can write them down or produce them. Voice memos pile up and go nowhere. Today, getting from "I hummed something" to "a real song" takes music theory, a DAW and hours of work.

## The magic moment (first 15 seconds of the video)

1. Press record and hum about 5 seconds.
2. **Notes appear on the staff live, while you hum.**
3. Pick "lo-fi" and press play: drums, bass and chords kick in under *your* melody.
4. Tap "orchestral": the same tune, now with strings.

## Scope: one deep feature

### Core engine (spend ~80% of the effort here): turning a messy hum into a clean melody
1. **Pitch tracking:** audio → a frequency over time. Use Spotify's open-source **basic-pitch**, which runs in the browser with TF.js, or a CREPE-style model.
2. **Note segmentation:** split the continuous pitch into notes (onsets, holds, breaths) and ignore wobble and vibrato.
3. **Key detection + snapping:** detect the key and snap slightly off-pitch notes to it. Hummers are rarely in tune.
4. **Tempo + quantization:** estimate the BPM and snap rhythms to a grid (8th or 16th notes).
5. **Harmonization, with no music theory required:**
   - `tonal.js` does the theory: it gives the 7 chords that belong to the detected key.
   - For each bar, pick the chord that shares the most notes with the melody in that bar. It's a simple scoring loop, about 30 lines.
   - **Rule of thumb:** start on the home chord (I) and end on it.

### Output layer: two tiers
- **Sheet music:** render with VexFlow or abcjs, editable (drag a note to fix it).
- **Instant preview (Tone.js, runs in the browser, plays immediately):** your melody plus chords, a bass line and a drum loop. Each style is a small template file: tempo, drum pattern and instrument samples.
- **"Produce it" (Hugging Face, the big wow):**
  - Send the hum plus a style prompt (e.g. "lo-fi hip hop, warm piano, vinyl crackle") to **`facebook/musicgen-melody`**.
  - It generates a fully produced track that follows your melody, with no music theory needed.
  - It takes ~10–30s on a GPU, so show a fun "producing…" animation.
  - Run it on a **Hugging Face Space with ZeroGPU** (free tier, but with quotas) or a paid Inference Endpoint while recording the demo.
  - It works directly in `transformers` (`MusicgenMelodyForConditionalGeneration`).
  - Ship 3 polished style prompts: **lo-fi, rock, orchestral**.
- **Export:** MIDI, plus audio files from both tiers.

### Optional Hugging Face swaps
- **Pitch tracking:** compare basic-pitch against a CREPE-family model in week 1 and keep whichever handles hums better.
- **Generation:** if MusicGen's quality or speed disappoints, try other melody-conditioned music models on Hugging Face. Pick by week 3.

### Hardcoded / mocked (do not build)
- No accounts. Projects live in the browser.
- No multi-track editing, lyrics or vocals.
- A few pre-recorded demo hums ready as a fallback.

## Stack (proposed)
- **Frontend:** Next.js + React + Tailwind, with Framer Motion for UI motion.
- **Audio in:** Web Audio API / MediaRecorder.
- **Pitch:** basic-pitch (TF.js), running client-side.
- **Notation:** VexFlow or abcjs.
- **Playback:** Tone.js + soundfont samples.
- **Theory helper:** tonal.js (keys, scales, chords).
- **Generation backend:** Python + `transformers` on a Hugging Face Space (Gradio API), called from the web app.
- **Hosting:** Vercel, or Deployxa if you opt into its prize.
- Keep a running list of every library, API and AI tool used (the submission requires it).

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Hum transcription is inaccurate (the #1 risk) | Week 1 is spent only on this. Test 20 hums from different people. Key snapping and quantization hide a lot of errors, and note editing fixes the rest. |
| Rhythm sounds robotic | Add swing and humanize settings per style, plus velocity variation. |
| Backing tracks sound cheap | Use good samples and fewer instruments, done well. Spend week 4 on mixing (levels, reverb). |
| Browser audio latency or permission problems | Pre-recorded demo hums plus a file upload fallback. |
| The Hugging Face GPU queue is slow or out of quota during the demo | Cache the generated tracks for the demo hums, use a paid endpoint while recording, and keep the instant preview as a backup. |
| MusicGen drifts away from the melody | Use short clips (≤10s), tune the prompts, and show your notes alongside so the link to your hum is clear. |

## Team

**Solo**, building with Claude Code.
- **Claude Code writes the code.**
- **You:** product decisions, testing (record lots of hums, including from friends), demo recording and the Devpost page.

## Week-by-week plan

| Week | Dates | Goal | Done when |
|---|---|---|---|
| 1 | Nov 16–22 | Hum → clean notes (pitch, segmentation, key, quantization) | 15 of 20 test hums come out recognizable |
| 2 | Nov 23–29 | Sheet music rendering + live notes while recording + note editing | You hum and see correct notation |
| 3 | Nov 30–Dec 6 | Chord picking + Tone.js preview; Helper A gets the MusicGen-melody Space working | A hum plays back with chords, and "Produce it" returns a real track |
| 4 | Dec 7–13 | 3 polished styles, mixing, export, UI polish | It sounds good enough to share |
| 5 | Dec 14–20 | Deploy; 5–10 people try it (collect hums, reactions, quotes) | It's live, with real reactions on camera |
| — | Dec 21–24 | Video (≤3 min), Devpost page, public repo | **Submitted Dec 24** |

## 3-minute video outline
- **0:00–0:15:** hook. "Everyone has songs stuck in their head." Hum, notes appear, play → full band.
- **0:15–1:30:** switch styles, edit a note, export. Show a friend's hum becoming a song.
- **1:30–2:15:** how it works (the pipeline: pitch → notes → key/tempo → chords → arrangement).
- **2:15–2:45:** impact: people who "can't do music" making music, plus reactions.
- **2:45–3:00:** what's next (lyrics, collaboration, a music teaching mode).

## Decisions
- Solo. Claude Code builds; you test, decide and present.
- Minimal music theory, so tonal.js plus a simple chord-scoring loop handles the preview, and MusicGen-melody handles full production.
- Hugging Face models are allowed. List each one in the submission.

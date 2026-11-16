# LectureGame — Design Doc

**Hackathon:** GenHacks Open 2026 · **Deadline:** Dec 26, 2026, 12:00 AM ET (aim to submit Dec 24)
**Track:** Open
**Judging:** Impact / Technical / Creativity / Presentation, 25% each

## One-line pitch

Drop in your lecture slides, and 20 seconds later you're in a boss fight where every attack is a question from *your* course.

## The problem

Studying from slides is passive and boring. Re-reading feels productive, but it isn't. Active recall works, but making flashcards takes hours, so students skip it.

## The magic moment (first 15 seconds of the video)

1. Drag a real lecture PDF onto the page.
2. The boss "assembles" on screen while the questions stream in.
3. Within about 20 seconds the fight starts. Question 1 says **"from slide 7"** and shows the slide thumbnail.

Everything else in the product exists to make this moment land.

## Scope: one deep feature

### Core engine (spend ~80% of the effort here)
- **PDF → slides:** extract the text per slide, plus a thumbnail per slide.
- **Slides → questions:** an LLM returns structured JSON per question with these fields:
  - `question`
  - `correct`
  - 3 `distractors` that sound right but are wrong (common misconceptions, not obviously silly answers)
  - `explanation`
  - `slide_number`
- **Streaming:** the first 3–5 questions arrive fast so the game starts while the rest are still generating.
- **Grounding:** every question cites its slide. A wrong answer shows the explanation and the slide thumbnail.
- **Revenge round:** the boss comes back at the end, armed only with the questions you got wrong (lightweight spaced repetition).

### Game layer (one mode only)
- Turn-based boss fight:
  - a correct answer hits the boss
  - a wrong answer makes the boss hit you
  - answering quickly builds a combo
- Boss HP equals the number of questions, and the boss's name and look are themed from the lecture title.
- End screen: your score, your weakest slides, and a "rematch on weak spots" button.

### Hardcoded / mocked (do not build)
- No accounts or login. State lives in the browser.
- No multiplayer, leaderboards or course library.
- 3 polished demo PDFs ready to go (e.g. bio, CS, history).

## Stack (proposed)
- **Frontend:** Next.js + React + Tailwind, with Framer Motion for UI motion.
- **Game:** Canvas, or plain React with sprites. Use Phaser only if animations get complex.
- **PDF:** pdf.js (text and thumbnails, client-side).
- **LLM:** Claude API (`claude-sonnet-5-5`) with structured JSON output and streaming.
- **Hosting:** Vercel, or Deployxa if you opt into the "Best Use of Deployxa" prize. Check its requirements first.
- Keep a running list of every library, API and AI tool used (the submission requires it).

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Bad questions (trivial, or wrong answers that are easy to spot) | Week 1 is spent only on question quality, tested against 5 real decks. Write a rubric and iterate on the prompt. |
| Slow generation kills the magic moment | Stream the results, start the game after the first few questions, and make the loading animation part of the show. |
| Image-heavy slides with little text | Fall back to sending slide images to a vision-capable model. Pick demo decks that work well. |
| API fails during recording | The demo is pre-recorded. Cache the generated question sets for the demo PDFs. |

## Week-by-week plan

| Week | Dates | Goal | Done when |
|---|---|---|---|
| 1 | Nov 16–22 | PDF → question pipeline + quality | 5 real decks produce questions you'd actually want to study from |
| 2 | Nov 23–29 | Core boss-fight loop wired to real questions | You can play a full fight from an uploaded PDF |
| 3 | Nov 30–Dec 6 | Streaming start, slide citations, revenge round | The game starts in under 20s, and wrong answers show the slide |
| 4 | Dec 7–13 | Polish: animation, sound, boss theming, end screen | It looks good enough to screen-record |
| 5 | Dec 14–20 | Deploy, test with 5 classmates, collect quotes and stats | It's live, and you have real user feedback |
| — | Dec 21–24 | Record and edit the video (≤3 min), Devpost page, public repo | **Submitted Dec 24** (2-day buffer) |

## 3-minute video outline
- **0:00–0:15:** hook. "Studying slides is boring. Watch this." Drag in the PDF, and the boss appears.
- **0:15–1:30:** the fight. Get one question right, get one wrong, show the slide citation, then the revenge round.
- **1:30–2:15:** how it works (a short architecture view: streaming, grounding, misconception-based wrong answers).
- **2:15–2:45:** impact: classmate quotes and a before/after stat.
- **2:45–3:00:** what's next (teachers upload once and the whole class plays; adaptive difficulty).

## Open questions
- Solo or team? (The plan assumes solo.)
- Which 3 demo lecture PDFs? Ideally from your own real courses.

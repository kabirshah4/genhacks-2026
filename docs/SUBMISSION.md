# GenHacks submission: Murmur

**Deadline:** Saturday, Dec 26, 2026, 5:00 PM Eastern. Aim to submit Dec 24.
**Track:** Open (there's no AI inside the app, so the AI track is a weaker fit)
**Prizes (CAD):** $500 / $200 / $150 for the top 3, $50 per track winner
**Judging:** Impact, Technical execution, Creativity, Presentation (25% each)

## Checklist

- [ ] Join GenHacks on Devpost (every team member)
- [x] Site online: https://murmur-hum.year-one-simulator.workers.dev (rooms server live too; tested Dec 24)
- [ ] Try a room from two real phones
- [ ] 5 people hum into it; write down what happened (see "Real people" below)
- [ ] Record the video (3 minutes max), upload to YouTube with embedding on
- [ ] Judges can open the code (the GitHub repo is private right now)
- [ ] Choose the Open track, add every team member, submit

## Devpost page (draft)

**Name:** Murmur

**Tagline:** Hum the tune stuck in your head. Get a full beat back.

**Try it:** https://murmur-hum.year-one-simulator.workers.dev

### What it does

You hum four bars. Murmur works out the notes, finds the key, picks chords that fit, and builds drums and bass around your tune in one of seven genres. Then it burns the beat onto a disc you drop into the HB-1, a little 3D music machine.

In a Friends room, each person takes a part: one hums the tune, one hums the bass, one beatboxes the drums. Everyone records over each other and hears one beat.

### Why we made it

Plenty of people have a melody in their head and no way to get it out. Music software expects you to know chords, keys and a screen full of knobs. Everybody can hum.

### How we built it

- **Hum to notes:** our own pitch tracker and note splitter, running in the browser. We tuned its settings on 400 real hums and 31 sung clips, and scored it on singers it had never heard.
- **Notes to a beat:** it finds the key, then picks the chord in each bar that shares the most notes with your tune. Bass follows the chords.
- **Drums:** some grooves are learned from real drummers in Google Magenta's Groove MIDI Dataset, including how hard and how late they hit.
- **The machine:** modelled in Blender, rendered with Three.js. It only draws when something moves.
- **Friends rooms:** a Cloudflare Worker with one Durable Object per room. Only notes are sent. Your voice never leaves your device.

### Challenges

Nobody hums in tune. Notes slide, wobble and start late, so most of the work went into deciding where one note ends and the next begins.

### Real people

> FILL IN with real results only: how many people tried it, how many got a beat that sounded like their tune, one quote (ask first).

### What's next

> FILL IN: one or two things you actually want to add.

### Built with

React, TypeScript, Vite, Tailwind CSS, Three.js, React Three Fiber, Tone.js, Motion, anime.js, React Aria, Untitled UI icons, Iconoir, uqr, Cloudflare Workers, Durable Objects, Blender

### Credits and AI tools

- **AI tools:** Claude Code (Anthropic) wrote much of the code with our direction and testing.
- **Data:** Groove MIDI Dataset (Google Magenta, CC BY 4.0), HumTrans (CC BY-NC 4.0), vocadito (CC BY 4.0). No dataset audio is in the repo.
- **Sounds:** Stargate sample pack and VCSL (CC0).
- **UI:** "Listening" indicator adapted from Uiverse.io by JkHuger (MIT).

## Video script (about 2:15)

Record the screen with sound. Film the humming on a phone: a real face humming badly is the best shot you have.

| Time | Show | Say |
|---|---|---|
| 0:00 | You, humming at the laptop. No intro, no title card. | (just hum) |
| 0:08 | The disc drops in and the beat plays. Let it play 6 seconds. | "That was my hum. This is Murmur." |
| 0:20 | Hum again, then press 2, 4 and 7 in the genre picker | "Same tune as trap. As house. As R&B." |
| 0:45 | Press Enter; the disc drops into the HB-1. Scratch it, move the tempo fader. | "When one sounds right, I burn it to a disc." |
| 1:05 | Studio tab: the tune, drums and bass rows | "It found my notes, worked out the key, and picked chords that fit. The drums come from real drummers' timing." |
| 1:25 | Three friends, three phones, one room | "Now with friends. One beatboxes, one hums bass, one hums the tune." |
| 1:50 | Everyone hears the finished beat. Film their faces. | (let it play) |
| 2:05 | The disc in the crate | "Everybody can hum. Murmur does the rest. Go try it." |

**Before recording:** wear headphones so the beat doesn't leak into the mic, close other tabs, and add `?intro` to the address to replay the opening animation.

## Plan to Dec 24

| Dates | Do |
|---|---|
| Dec 16–17 | Join on Devpost, put the app online, test a room on two phones |
| Dec 18–20 | Five people try it; fix whatever confuses them |
| Dec 21–22 | Film and edit the video |
| Dec 23–24 | Fill in the page, open the repo, submit |

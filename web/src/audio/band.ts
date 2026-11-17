// Style-specific instrument kits.
// Drums, 808 and piano are real CC0 samples (see public/samples/CREDITS.md);
// pads, bells and the electric piano lead are Tone.js synths.
// House, drill, afrobeats and R&B get their instruments from kits.ts.
// A fresh Band is created per playback; disposing it silences everything it scheduled.

import * as Tone from 'tone'
import { midiToFreq } from '../engine/dsp.ts'
import { styleInfo, type StyleId } from '../engine/styles.ts'
import { type ChordEvent, type DrumHit, type DrumType, type Grid, type Note, stepSeconds } from '../engine/types.ts'
import { type DrumVoice, type PolyInstrument, PIANO_URLS, SAMPLES, extraBass, extraDrums, extraKeys, extraLead, isExtra } from './kits.ts'

export type Parts = {
  drums: DrumHit[]
  bass: Note[]
  melody: Note[]
  chords: ChordEvent[]
}

export type Mute = { drums?: boolean; bass?: boolean; melody?: boolean; chords?: boolean }

/** Live mix levels, 0–1 (0.8 ≈ the default balance). */
export type Mix = { drums: number; bass: number; keys: number; lead: number }

export type PlayOptions = {
  transpose?: number // semitones for pitched parts (may be fractional)
  drumShift?: number // semitones for the drum samples (tape-speed effect)
  swing?: number // fraction of a 16th that off-beats are delayed (overrides the style's)
}

export class Band {
  private nodes: Tone.ToneAudioNode[] = []
  private sources: Tone.Noise[] = []
  private last = new Map<string, number>()
  private style: StyleId
  private drums: Record<DrumType, DrumVoice>
  private bass: Tone.MonoSynth | Tone.Sampler
  private lead: Tone.FMSynth | Tone.Synth
  private keys: PolyInstrument
  private click: Tone.Synth
  private buses!: Record<keyof Mix, Tone.Gain>
  private tone!: Tone.Filter
  private verb!: Tone.Freeverb

  /** Build a band and wait for its samples to load. */
  static async create(style: StyleId): Promise<Band> {
    const b = new Band(style)
    await Tone.loaded()
    return b
  }

  private constructor(style: StyleId) {
    this.style = style
    const k = <T extends Tone.ToneAudioNode>(n: T): T => {
      this.nodes.push(n)
      return n
    }

    // ---- master bus
    const limiter = k(new Tone.Limiter(-1).toDestination())
    const comp = k(new Tone.Compressor({ threshold: -16, ratio: 3, attack: 0.01, release: 0.2 }).connect(limiter))
    // the Tone control: a master low-pass, wide open by default
    this.tone = k(new Tone.Filter({ frequency: 18000, type: 'lowpass', rolloff: -24 }).connect(comp))
    let master: Tone.ToneAudioNode = this.tone
    if (style === 'lofi') {
      // tape-ish: roll off the highs, add quiet vinyl hiss
      master = k(new Tone.Filter(4200, 'lowpass').connect(this.tone))
      const hiss = new Tone.Noise('pink')
      hiss.volume.value = -44
      hiss.connect(k(new Tone.Filter(5000, 'bandpass')).connect(comp))
      hiss.start()
      this.sources.push(hiss)
    }
    const verb = k(new Tone.Freeverb({ roomSize: style === 'trap' ? 0.8 : 0.6, dampening: 2500, wet: 0.28 }).connect(master))
    this.verb = verb
    // one gain per part, so the mix faders can move live
    const bus = (to: Tone.ToneAudioNode) => k(new Tone.Gain(1).connect(to))

    // ---- drums (samples)
    const drumBus = bus(master)
    if (style === 'boombap') drumBus.connect(k(new Tone.Distortion(0.12).connect(master)))
    const drum = (type: DrumType, vol: number, out: Tone.ToneAudioNode = drumBus) => {
      const s = k(new Tone.Sampler({ urls: { C3: `${style}-${type}.mp3` }, baseUrl: `${SAMPLES}drums/` }).connect(out))
      s.volume.value = vol
      return s
    }
    const snareSend = k(new Tone.Gain(1).connect(drumBus))
    snareSend.connect(k(new Tone.Gain(0.25).connect(verb)))
    this.drums = isExtra(style)
      ? extraDrums(style, k, drumBus, snareSend)
      : {
          kick: drum('kick', style === 'trap' ? -4 : -2),
          snare: drum('snare', style === 'lofi' ? -6 : -3, snareSend),
          hat: drum('hat', style === 'trap' ? -12 : -10),
        }

    // ---- bass
    if (isExtra(style)) {
      const bassBus = bus(master)
      this.buses = { drums: drumBus, bass: bassBus } as Record<keyof Mix, Tone.Gain>
      this.bass = extraBass(style, k, bassBus)
    } else if (style === 'trap') {
      // real 808 sample, pitched to the chord roots, with a bit of grit
      const bassBus = bus(master)
      this.buses = { drums: drumBus, bass: bassBus } as Record<keyof Mix, Tone.Gain>
      const grit = k(new Tone.Distortion(0.25).connect(k(new Tone.Filter(1200, 'lowpass').connect(bassBus))))
      this.bass = k(new Tone.Sampler({ urls: { A1: 'trap-808.mp3' }, baseUrl: `${SAMPLES}drums/`, release: 0.15 }).connect(grit))
      this.bass.volume.value = -3
    } else {
      this.bass = k(
        new Tone.MonoSynth({
          oscillator: { type: style === 'lofi' ? 'triangle' : 'sawtooth' },
          filter: { Q: 1, type: 'lowpass' },
          filterEnvelope: { attack: 0.005, decay: 0.25, sustain: 0.2, baseFrequency: 90, octaves: 2.5 },
          envelope: { attack: 0.006, decay: 0.3, sustain: 0.6, release: 0.12 },
        }),
      )
      const bassBus = bus(master)
      this.buses = { drums: drumBus, bass: bassBus } as Record<keyof Mix, Tone.Gain>
      this.bass.connect(bassBus)
      this.bass.volume.value = style === 'lofi' ? -6 : -9
    }

    // ---- keys (chords)
    if (isExtra(style)) {
      this.buses.keys = bus(verb)
      this.keys = extraKeys(style, k, this.buses.keys)
    } else if (style === 'trap') {
      const dark = k(new Tone.Filter(1100, 'lowpass').connect(verb))
      this.buses.keys = bus(dark)
      const pad = k(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'fatsawtooth', count: 3, spread: 25 }, envelope: { attack: 0.4, decay: 0.5, sustain: 0.7, release: 1.5 } }).connect(this.buses.keys))
      pad.volume.value = -24
      this.keys = { triggerAttackRelease: (n, d, t, v) => pad.triggerAttackRelease(toFreqs(n), d, t, v) }
    } else {
      // real upright piano; lo-fi gets a muffled, wobbly tape treatment
      let out: Tone.ToneAudioNode = verb
      if (style === 'lofi') {
        const wobble = k(new Tone.Vibrato({ frequency: 0.5, depth: 0.06 }).connect(verb))
        out = k(new Tone.Filter(2200, 'lowpass').connect(wobble))
      }
      this.buses.keys = bus(out)
      const piano = k(new Tone.Sampler({ urls: PIANO_URLS, baseUrl: `${SAMPLES}piano/`, release: 0.8 }).connect(this.buses.keys))
      piano.volume.value = style === 'lofi' ? -8 : -6
      this.keys = { triggerAttackRelease: (n, d, t, v) => piano.triggerAttackRelease(toFreqs(n), d, t, v) }
    }

    // ---- lead (your hummed melody)
    this.buses.lead = bus(verb)
    if (isExtra(style)) {
      this.lead = extraLead(style, k, this.buses.lead)
    } else if (style === 'trap') {
      // bell / pluck
      this.lead = k(new Tone.FMSynth({ harmonicity: 3.01, modulationIndex: 12, envelope: { attack: 0.002, decay: 1.0, sustain: 0.1, release: 0.6 }, modulationEnvelope: { attack: 0.002, decay: 0.4, sustain: 0, release: 0.3 } }).connect(this.buses.lead))
      this.lead.volume.value = -10
    } else if (style === 'lofi') {
      // soft electric-piano lead
      this.lead = k(new Tone.FMSynth({ harmonicity: 3, modulationIndex: 1.4, envelope: { attack: 0.005, decay: 1.2, sustain: 0.4, release: 0.8 }, modulationEnvelope: { attack: 0.002, decay: 0.5, sustain: 0.2, release: 0.5 } }).connect(this.buses.lead))
      this.lead.volume.value = -8
    } else {
      this.lead = k(new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.3 } }).connect(this.buses.lead))
      this.lead.volume.value = -9
    }

    this.click = k(new Tone.Synth({ oscillator: { type: 'square' }, envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.01 } }).toDestination())
    this.click.volume.value = -14
  }

  /** Mix faders: 0–1 per part (0.8 = default level). Takes effect immediately. */
  setMix(m: Mix) {
    for (const k of Object.keys(m) as (keyof Mix)[]) this.buses[k].gain.rampTo((m[k] / 0.8) ** 2, 0.05)
  }
  /** Tone: 0 = dark (≈300 Hz) … 1 = open (18 kHz). */
  setTone(v: number) {
    this.tone.frequency.rampTo(300 * Math.pow(60, v), 0.05)
  }
  /** Space: reverb amount, 0–1. */
  setSpace(v: number) {
    this.verb.wet.rampTo(v * 0.7, 0.05)
  }

  /** Lo-fi and R&B roll their chords instead of hitting every note at once. */
  private strums() {
    return this.style === 'lofi' || this.style === 'rnb'
  }

  /** Mono synths throw if two events share a start time; nudge duplicates forward. */
  private safe(id: string, t: number): number {
    const prev = this.last.get(id) ?? -1
    const out = t <= prev ? prev + 0.002 : t
    this.last.set(id, out)
    return out
  }

  /** Metronome beats at absolute context times. */
  clicks(start: number, beats: number, beatSec: number) {
    for (let i = 0; i < beats; i++) this.click.triggerAttackRelease(i % 4 === 0 ? 1760 : 880, 0.03, this.safe('click', start + i * beatSec))
  }

  /** Schedule one pass of the song starting at absolute context time `start`. */
  play(parts: Parts, grid: Grid, start: number, mute: Mute = {}, opts: PlayOptions = {}) {
    const sd = stepSeconds(grid)
    const swing = opts.swing ?? styleInfo(this.style).swing
    const tr = opts.transpose ?? 0
    const drumNote = midiToFreq(48 + (opts.drumShift ?? 0)) // samples are mapped at C3
    const at = (step: number) => {
      const swung = Number.isInteger(step) && step % 2 === 1 ? swing * sd : 0
      return start + step * sd + swung
    }

    if (!mute.drums) {
      for (const h of [...parts.drums].sort((a, b) => a.step - b.step)) {
        // learned microtiming from real drummers; recorded/edited hits sit on the grid
        const t = Math.max(start, at(h.step) + (h.offset ?? 0) * sd)
        this.drums[h.type].triggerAttack(drumNote, t, h.velocity ?? 0.8)
      }
    }
    if (!mute.bass) {
      for (const n of parts.bass) this.bass.triggerAttackRelease(midiToFreq(n.midi + tr), n.length * sd * 0.95, this.safe('bass', at(n.step)))
    }
    if (!mute.melody) {
      for (const n of parts.melody) this.lead.triggerAttackRelease(midiToFreq(n.midi + tr), n.length * sd * 0.95, this.safe('lead', at(n.step)))
    }
    if (!mute.chords) {
      for (const c of parts.chords) {
        const t = at(c.step)
        if (this.strums()) {
          // gentle strum, bottom to top
          c.midis.forEach((m, i) => this.keys.triggerAttackRelease(m + tr, c.length * sd * 0.98, t + i * 0.022, 0.55))
        } else {
          this.keys.triggerAttackRelease(c.midis.map((m) => m + tr), c.length * sd * 0.98, t, 0.7)
        }
      }
    }
  }

  // ---------------------------------------------------------------- continuous loop
  // Plays the parts on Tone's Transport, one 16th at a time, reading the current settings
  // at every step — so tempo glides and pitch/swing/groove changes land on the next note
  // instead of stopping and restarting the music.

  private loopState: { byStep: Map<number, { drums: DrumHit[]; bass: Note[]; melody: Note[]; chords: ChordEvent[] }>; steps: number; mute: Mute; opts: PlayOptions; step: number; id: number } | null = null

  private index(parts: Parts, steps: number) {
    const byStep = new Map<number, { drums: DrumHit[]; bass: Note[]; melody: Note[]; chords: ChordEvent[] }>()
    const at = (s: number) => {
      const k = ((Math.floor(s) % steps) + steps) % steps
      let e = byStep.get(k)
      if (!e) byStep.set(k, (e = { drums: [], bass: [], melody: [], chords: [] }))
      return e
    }
    parts.drums.forEach((h) => at(h.step).drums.push(h))
    parts.bass.forEach((n) => at(n.step).bass.push(n))
    parts.melody.forEach((n) => at(n.step).melody.push(n))
    parts.chords.forEach((c) => at(c.step).chords.push(c))
    return byStep
  }

  /** Start looping `parts` (grid.bars long) until disposed. */
  startLoop(parts: Parts, grid: Grid, opts: PlayOptions = {}, mute: Mute = {}) {
    const tr = Tone.getTransport()
    tr.stop()
    tr.cancel()
    tr.position = 0
    tr.bpm.value = grid.bpm
    const steps = grid.bars * 16
    const id = tr.scheduleRepeat((time) => this.tick(time), '16n')
    this.loopState = { byStep: this.index(parts, steps), steps, mute, opts, step: 0, id }
    tr.start('+0.05')
  }

  /** Change things while it plays. Tempo glides; everything else applies from the next step. */
  update(u: { parts?: Parts; opts?: PlayOptions; bpm?: number; mute?: Mute }) {
    const L = this.loopState
    if (!L) return
    if (u.parts) L.byStep = this.index(u.parts, L.steps)
    if (u.opts) L.opts = u.opts
    if (u.mute) L.mute = u.mute
    if (u.bpm) Tone.getTransport().bpm.rampTo(u.bpm, 0.25)
  }

  private tick(time: number) {
    const L = this.loopState
    if (!L) return
    const s = L.step++ % L.steps
    const e = L.byStep.get(s)
    if (!e) return
    const sd = 60 / Tone.getTransport().bpm.value / 4
    const { opts, mute } = L
    const swing = opts.swing ?? styleInfo(this.style).swing
    const tr = opts.transpose ?? 0
    const drumNote = midiToFreq(48 + (opts.drumShift ?? 0))
    const swung = s % 2 === 1 ? swing * sd : 0
    const now = Tone.now()
    const t0 = time + swung
    if (!mute.drums)
      for (const h of e.drums) {
        const frac = h.step - Math.floor(h.step)
        const t = Math.max(now, time + (frac ? frac * sd : swung) + (h.offset ?? 0) * sd)
        this.drums[h.type].triggerAttack(drumNote, t, h.velocity ?? 0.8)
      }
    if (!mute.bass) for (const n of e.bass) this.bass.triggerAttackRelease(midiToFreq(n.midi + tr), n.length * sd * 0.95, this.safe('bass', t0))
    if (!mute.melody) for (const n of e.melody) this.lead.triggerAttackRelease(midiToFreq(n.midi + tr), n.length * sd * 0.95, this.safe('lead', t0))
    if (!mute.chords)
      for (const c of e.chords) {
        if (this.strums()) c.midis.forEach((m, i) => this.keys.triggerAttackRelease(m + tr, c.length * sd * 0.98, t0 + i * 0.022, 0.55))
        else this.keys.triggerAttackRelease(c.midis.map((m) => m + tr), c.length * sd * 0.98, t0, 0.7)
      }
  }

  dispose() {
    if (this.loopState) {
      const tr = Tone.getTransport()
      tr.clear(this.loopState.id)
      tr.stop()
      tr.cancel()
      this.loopState = null
    }
    for (const s of this.sources) s.stop()
    for (const n of [...this.sources, ...this.nodes]) n.dispose()
    this.nodes = []
    this.sources = []
  }
}

const toFreqs = (n: number | number[]) => (Array.isArray(n) ? n.map(midiToFreq) : midiToFreq(n))

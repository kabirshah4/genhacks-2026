// Style-specific instrument kits.
// Drums, 808 and piano are real CC0 samples (see public/samples/CREDITS.md);
// pads, bells and the electric piano lead are Tone.js synths.
// A fresh Band is created per playback; disposing it silences everything it scheduled.

import * as Tone from 'tone'
import { midiToFreq } from '../engine/dsp.ts'
import { styleInfo, type StyleId } from '../engine/styles.ts'
import { type ChordEvent, type DrumHit, type DrumType, type Grid, type Note, stepSeconds } from '../engine/types.ts'

export type Parts = {
  drums: DrumHit[]
  bass: Note[]
  melody: Note[]
  chords: ChordEvent[]
}

export type Mute = { drums?: boolean; bass?: boolean; melody?: boolean; chords?: boolean }

const SAMPLES = `${import.meta.env.BASE_URL}samples/`

const PIANO_URLS: Record<string, string> = {}
for (let o = 2; o <= 6; o++) {
  PIANO_URLS[`A${o}`] = `A${o}.mp3`
  PIANO_URLS[`C#${o}`] = `Cs${o}.mp3`
  PIANO_URLS[`F${o}`] = `F${o}.mp3`
}

type PolyInstrument = {
  triggerAttackRelease: (notes: number | number[], dur: number, time: number, vel?: number) => unknown
}

export class Band {
  private nodes: Tone.ToneAudioNode[] = []
  private sources: Tone.Noise[] = []
  private last = new Map<string, number>()
  private style: StyleId
  private drums: Record<DrumType, Tone.Sampler>
  private bass: Tone.MonoSynth | Tone.Sampler
  private lead: Tone.FMSynth | Tone.Synth
  private keys: PolyInstrument
  private click: Tone.Synth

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
    let master: Tone.ToneAudioNode = comp
    if (style === 'lofi') {
      // tape-ish: roll off the highs, add quiet vinyl hiss
      master = k(new Tone.Filter(4200, 'lowpass').connect(comp))
      const hiss = new Tone.Noise('pink')
      hiss.volume.value = -44
      hiss.connect(k(new Tone.Filter(5000, 'bandpass')).connect(comp))
      hiss.start()
      this.sources.push(hiss)
    }
    const verb = k(new Tone.Freeverb({ roomSize: style === 'trap' ? 0.8 : 0.6, dampening: 2500, wet: 0.28 }).connect(master))

    // ---- drums (samples)
    const drumBus = k(new Tone.Gain(style === 'lofi' ? 0.8 : 1).connect(master))
    if (style === 'boombap') drumBus.connect(k(new Tone.Distortion(0.12).connect(master)))
    const drum = (type: DrumType, vol: number, out: Tone.ToneAudioNode = drumBus) => {
      const s = k(new Tone.Sampler({ urls: { C3: `${style}-${type}.mp3` }, baseUrl: `${SAMPLES}drums/` }).connect(out))
      s.volume.value = vol
      return s
    }
    const snareSend = k(new Tone.Gain(1).connect(drumBus))
    snareSend.connect(k(new Tone.Gain(0.25).connect(verb)))
    this.drums = {
      kick: drum('kick', style === 'trap' ? -4 : -2),
      snare: drum('snare', style === 'lofi' ? -6 : -3, snareSend),
      hat: drum('hat', style === 'trap' ? -12 : -10),
    }

    // ---- bass
    if (style === 'trap') {
      // real 808 sample, pitched to the chord roots, with a bit of grit
      const grit = k(new Tone.Distortion(0.25).connect(k(new Tone.Filter(1200, 'lowpass').connect(master))))
      this.bass = k(new Tone.Sampler({ urls: { A1: 'trap-808.mp3' }, baseUrl: `${SAMPLES}drums/`, release: 0.15 }).connect(grit))
      this.bass.volume.value = -3
    } else {
      this.bass = k(
        new Tone.MonoSynth({
          oscillator: { type: style === 'lofi' ? 'triangle' : 'sawtooth' },
          filter: { Q: 1, type: 'lowpass' },
          filterEnvelope: { attack: 0.005, decay: 0.25, sustain: 0.2, baseFrequency: 90, octaves: 2.5 },
          envelope: { attack: 0.006, decay: 0.3, sustain: 0.6, release: 0.12 },
        }).connect(master),
      )
      this.bass.volume.value = style === 'lofi' ? -6 : -9
    }

    // ---- keys (chords)
    if (style === 'trap') {
      const dark = k(new Tone.Filter(1100, 'lowpass').connect(verb))
      const pad = k(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'fatsawtooth', count: 3, spread: 25 }, envelope: { attack: 0.4, decay: 0.5, sustain: 0.7, release: 1.5 } }).connect(dark))
      pad.volume.value = -24
      this.keys = { triggerAttackRelease: (n, d, t, v) => pad.triggerAttackRelease(toFreqs(n), d, t, v) }
    } else {
      // real upright piano; lo-fi gets a muffled, wobbly tape treatment
      let out: Tone.ToneAudioNode = verb
      if (style === 'lofi') {
        const wobble = k(new Tone.Vibrato({ frequency: 0.5, depth: 0.06 }).connect(verb))
        out = k(new Tone.Filter(2200, 'lowpass').connect(wobble))
      }
      const piano = k(new Tone.Sampler({ urls: PIANO_URLS, baseUrl: `${SAMPLES}piano/`, release: 0.8 }).connect(out))
      piano.volume.value = style === 'lofi' ? -8 : -6
      this.keys = { triggerAttackRelease: (n, d, t, v) => piano.triggerAttackRelease(toFreqs(n), d, t, v) }
    }

    // ---- lead (your hummed melody)
    if (style === 'trap') {
      // bell / pluck
      this.lead = k(new Tone.FMSynth({ harmonicity: 3.01, modulationIndex: 12, envelope: { attack: 0.002, decay: 1.0, sustain: 0.1, release: 0.6 }, modulationEnvelope: { attack: 0.002, decay: 0.4, sustain: 0, release: 0.3 } }).connect(verb))
      this.lead.volume.value = -10
    } else if (style === 'lofi') {
      // soft electric-piano lead
      this.lead = k(new Tone.FMSynth({ harmonicity: 3, modulationIndex: 1.4, envelope: { attack: 0.005, decay: 1.2, sustain: 0.4, release: 0.8 }, modulationEnvelope: { attack: 0.002, decay: 0.5, sustain: 0.2, release: 0.5 } }).connect(verb))
      this.lead.volume.value = -8
    } else {
      this.lead = k(new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.3 } }).connect(verb))
      this.lead.volume.value = -9
    }

    this.click = k(new Tone.Synth({ oscillator: { type: 'square' }, envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.01 } }).toDestination())
    this.click.volume.value = -14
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
  play(parts: Parts, grid: Grid, start: number, mute: Mute = {}) {
    const sd = stepSeconds(grid)
    const swing = styleInfo(this.style).swing
    const at = (step: number) => {
      const swung = Number.isInteger(step) && step % 2 === 1 ? swing * sd : 0
      return start + step * sd + swung
    }

    if (!mute.drums) {
      for (const h of parts.drums) {
        // learned microtiming from real drummers; recorded/edited hits sit on the grid
        const t = Math.max(start, at(h.step) + (h.offset ?? 0) * sd)
        this.drums[h.type].triggerAttack('C3', t, h.velocity ?? 0.8)
      }
    }
    if (!mute.bass) {
      for (const n of parts.bass) this.bass.triggerAttackRelease(midiToFreq(n.midi), n.length * sd * 0.95, this.safe('bass', at(n.step)))
    }
    if (!mute.melody) {
      for (const n of parts.melody) this.lead.triggerAttackRelease(midiToFreq(n.midi), n.length * sd * 0.95, this.safe('lead', at(n.step)))
    }
    if (!mute.chords) {
      for (const c of parts.chords) {
        const t = at(c.step)
        if (this.style === 'lofi') {
          // gentle strum, bottom to top
          c.midis.forEach((m, i) => this.keys.triggerAttackRelease(m, c.length * sd * 0.98, t + i * 0.022, 0.55))
        } else {
          this.keys.triggerAttackRelease(c.midis, c.length * sd * 0.98, t, 0.7)
        }
      }
    }
  }

  dispose() {
    for (const s of this.sources) s.stop()
    for (const n of [...this.sources, ...this.nodes]) n.dispose()
    this.nodes = []
    this.sources = []
  }
}

const toFreqs = (n: number | number[]) => (Array.isArray(n) ? n.map(midiToFreq) : midiToFreq(n))

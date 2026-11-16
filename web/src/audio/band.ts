// Style-specific instrument kits, built from Tone.js synths (no downloads, works offline).
// A fresh Band is created per playback; disposing it silences everything it scheduled.

import * as Tone from 'tone'
import { midiToFreq } from '../engine/dsp.ts'
import { styleInfo, type StyleId } from '../engine/styles.ts'
import { type ChordEvent, type DrumHit, type Grid, type Note, stepSeconds } from '../engine/types.ts'

export type Parts = {
  drums: DrumHit[]
  bass: Note[]
  melody: Note[]
  chords: ChordEvent[]
}

export type Mute = { drums?: boolean; bass?: boolean; melody?: boolean; chords?: boolean }

type Trigger = (time: number, velocity: number) => void

export class Band {
  private nodes: Tone.ToneAudioNode[] = []
  private sources: Tone.Noise[] = []
  private last = new Map<string, number>()
  private style: StyleId
  private kick: Trigger
  private snare: Trigger
  private hat: Trigger
  private bass: Tone.MonoSynth
  private lead: Tone.FMSynth | Tone.Synth
  private keys: Tone.PolySynth
  private click: Tone.Synth

  constructor(style: StyleId = 'lofi') {
    this.style = style
    const k = <T extends Tone.ToneAudioNode>(n: T): T => {
      this.nodes.push(n)
      return n
    }

    // ---- master bus
    const limiter = k(new Tone.Limiter(-1).toDestination())
    const comp = k(new Tone.Compressor({ threshold: -18, ratio: 3, attack: 0.01, release: 0.2 }).connect(limiter))
    let master: Tone.ToneAudioNode = comp
    if (style === 'lofi') {
      // tape-ish: roll off the highs, add quiet vinyl hiss
      master = k(new Tone.Filter(3600, 'lowpass').connect(comp))
      const hiss = new Tone.Noise('pink')
      hiss.volume.value = -46
      hiss.connect(k(new Tone.Filter(5000, 'bandpass')).connect(comp))
      hiss.start()
      this.sources.push(hiss)
    }
    const verb = k(new Tone.Freeverb({ roomSize: style === 'trap' ? 0.8 : 0.6, dampening: 2500, wet: 0.3 }).connect(master))

    // ---- drums
    const drumBus = k(new Tone.Gain(1).connect(master))
    if (style === 'boombap') drumBus.connect(k(new Tone.Distortion(0.15).connect(master)))

    const kickSynth = k(
      new Tone.MembraneSynth({
        pitchDecay: style === 'trap' ? 0.02 : 0.04,
        octaves: style === 'trap' ? 4 : 6,
        envelope: { attack: 0.001, decay: style === 'trap' ? 0.15 : 0.32, sustain: 0 },
      }).connect(drumBus),
    )
    kickSynth.volume.value = style === 'boombap' ? 0 : -3
    this.kick = (t, v) => kickSynth.triggerAttackRelease('C1', 0.3, this.safe('kick', t), v)

    const snareNoise = k(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: style === 'trap' ? 0.12 : 0.18, sustain: 0 } }))
    snareNoise.connect(k(new Tone.Filter(style === 'trap' ? 1400 : 900, style === 'trap' ? 'bandpass' : 'highpass').connect(verb)))
    snareNoise.connect(drumBus)
    snareNoise.volume.value = style === 'lofi' ? -8 : -4
    const snareBody = k(new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.001, decay: 0.08, sustain: 0 } }).connect(drumBus))
    snareBody.volume.value = -10
    this.snare = (t, v) => {
      if (style === 'trap') {
        // clap: a few quick bursts
        for (let i = 0; i < 3; i++) snareNoise.triggerAttackRelease(0.02, this.safe('snare', t + i * 0.011), v * (0.7 + i * 0.15))
        snareNoise.triggerAttackRelease(0.12, this.safe('snare', t + 0.035), v)
      } else {
        snareNoise.triggerAttackRelease(0.15, this.safe('snare', t), v)
        snareBody.triggerAttackRelease(180, 0.08, this.safe('snareBody', t), v)
      }
    }

    const hatSynth = k(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: style === 'lofi' ? 0.05 : 0.035, sustain: 0 } }))
    hatSynth.connect(k(new Tone.Filter(style === 'lofi' ? 6000 : 8000, 'highpass').connect(drumBus)))
    hatSynth.volume.value = style === 'trap' ? -14 : -16
    this.hat = (t, v) => hatSynth.triggerAttackRelease(0.03, this.safe('hat', t), v)

    // ---- bass
    if (style === 'trap') {
      // 808: sine sub with a punchy pitch drop and grit
      const grit = k(new Tone.Distortion(0.35).connect(k(new Tone.Filter(1000, 'lowpass').connect(master))))
      this.bass = k(
        new Tone.MonoSynth({
          oscillator: { type: 'sine' },
          envelope: { attack: 0.003, decay: 1.2, sustain: 0.5, release: 0.25 },
          filterEnvelope: { attack: 0.001, decay: 0.1, sustain: 1, baseFrequency: 2000, octaves: 0 },
          portamento: 0.03,
        }).connect(grit),
      )
      this.bass.volume.value = -4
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
    if (style === 'lofi') {
      // Rhodes-ish electric piano with a slow tape wobble
      const wobble = k(new Tone.Vibrato({ frequency: 0.6, depth: 0.08 }).connect(verb))
      this.keys = k(
        new Tone.PolySynth(Tone.FMSynth, {
          harmonicity: 3,
          modulationIndex: 1.6,
          modulation: { type: 'sine' },
          envelope: { attack: 0.005, decay: 1.4, sustain: 0.35, release: 1.2 },
          modulationEnvelope: { attack: 0.002, decay: 0.5, sustain: 0.2, release: 0.5 },
        }).connect(wobble),
      )
      this.keys.volume.value = -14
    } else if (style === 'trap') {
      const dark = k(new Tone.Filter(1100, 'lowpass').connect(verb))
      this.keys = k(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'fatsawtooth', count: 3, spread: 25 }, envelope: { attack: 0.4, decay: 0.5, sustain: 0.7, release: 1.5 } }).connect(dark))
      this.keys.volume.value = -24
    } else {
      // piano-ish stabs
      this.keys = k(
        new Tone.PolySynth(Tone.FMSynth, {
          harmonicity: 2,
          modulationIndex: 3,
          envelope: { attack: 0.002, decay: 0.7, sustain: 0.05, release: 0.4 },
          modulationEnvelope: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.2 },
        }).connect(verb),
      )
      this.keys.volume.value = -12
    }

    // ---- lead (your hummed melody)
    if (style === 'trap') {
      // bell / pluck
      this.lead = k(new Tone.FMSynth({ harmonicity: 3.01, modulationIndex: 12, envelope: { attack: 0.002, decay: 1.0, sustain: 0.1, release: 0.6 }, modulationEnvelope: { attack: 0.002, decay: 0.4, sustain: 0, release: 0.3 } }).connect(verb))
      this.lead.volume.value = -10
    } else if (style === 'lofi') {
      this.lead = k(new Tone.FMSynth({ harmonicity: 2, modulationIndex: 0.8, envelope: { attack: 0.01, decay: 0.6, sustain: 0.6, release: 0.5 } }).connect(verb))
      this.lead.volume.value = -9
    } else {
      this.lead = k(new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.3 } }).connect(verb))
      this.lead.volume.value = -8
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
    const loose = this.style === 'lofi' ? 0.008 : this.style === 'boombap' ? 0.005 : 0
    const at = (step: number, humanize = 0) => {
      const swung = Number.isInteger(step) && step % 2 === 1 ? swing * sd : 0
      return start + step * sd + swung + (humanize ? (Math.random() * 2 - 1) * humanize : 0)
    }

    if (!mute.drums) {
      for (const h of [...parts.drums].sort((a, b) => a.step - b.step)) {
        const v = (h.velocity ?? 0.8) * (loose ? 0.9 + Math.random() * 0.2 : 1)
        const t = at(h.step, loose)
        if (h.type === 'kick') this.kick(t, v)
        else if (h.type === 'snare') this.snare(t, v)
        else this.hat(t, v)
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
          c.midis.forEach((m, i) => this.keys.triggerAttackRelease(midiToFreq(m), c.length * sd * 0.98, t + i * 0.025, 0.7))
        } else {
          this.keys.triggerAttackRelease(c.midis.map(midiToFreq), c.length * sd * 0.98, t, 0.8)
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

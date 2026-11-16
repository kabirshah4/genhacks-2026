// The instruments, built from Tone.js synths (no sample downloads, works offline).
// A fresh Band is created per playback; disposing it silences everything it scheduled.

import * as Tone from 'tone'
import { midiToFreq } from '../engine/dsp.ts'
import { type Chord, type DrumHit, type Grid, type Note, STEPS_PER_BAR, stepSeconds } from '../engine/types.ts'

export type Parts = {
  drums: DrumHit[]
  bass: Note[]
  melody: Note[]
  chords: Chord[]
}

export type Mute = { drums?: boolean; bass?: boolean; melody?: boolean; chords?: boolean }

export class Band {
  private nodes: Tone.ToneAudioNode[] = []
  private kick: Tone.MembraneSynth
  private snare: Tone.NoiseSynth
  private hat: Tone.MetalSynth
  private bass: Tone.MonoSynth
  private lead: Tone.Synth
  private pad: Tone.PolySynth
  private click: Tone.Synth

  constructor() {
    const out = this.keep(new Tone.Gain(0.8).toDestination())
    const verb = this.keep(new Tone.Freeverb({ roomSize: 0.6, dampening: 3000, wet: 0.25 }).connect(out))

    this.kick = this.keep(new Tone.MembraneSynth({ pitchDecay: 0.05, octaves: 6, envelope: { attack: 0.001, decay: 0.35, sustain: 0 } }).connect(out))
    this.kick.volume.value = -2

    const snareFilter = this.keep(new Tone.Filter(1800, 'bandpass').connect(verb))
    this.snare = this.keep(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.16, sustain: 0 } }).connect(snareFilter))
    this.snare.volume.value = 2

    this.hat = this.keep(new Tone.MetalSynth({ envelope: { attack: 0.001, decay: 0.05, release: 0.01 }, harmonicity: 5.1, modulationIndex: 32, resonance: 6000, octaves: 1.5 }).connect(out))
    this.hat.volume.value = -22

    this.bass = this.keep(new Tone.MonoSynth({
      oscillator: { type: 'sawtooth' },
      filter: { Q: 2, type: 'lowpass' },
      filterEnvelope: { attack: 0.005, decay: 0.2, sustain: 0.3, baseFrequency: 120, octaves: 2.5 },
      envelope: { attack: 0.005, decay: 0.2, sustain: 0.7, release: 0.1 },
    }).connect(out))
    this.bass.volume.value = -8

    this.lead = this.keep(new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.02, decay: 0.1, sustain: 0.8, release: 0.3 } }).connect(verb))
    this.lead.volume.value = -4

    this.pad = this.keep(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'sine' }, envelope: { attack: 0.2, decay: 0.3, sustain: 0.6, release: 0.8 } }).connect(verb))
    this.pad.volume.value = -16

    this.click = this.keep(new Tone.Synth({ oscillator: { type: 'square' }, envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.01 } }).connect(out))
    this.click.volume.value = -14
  }

  private keep<T extends Tone.ToneAudioNode>(n: T): T {
    this.nodes.push(n)
    return n
  }

  /** Metronome beats at absolute context times. */
  clicks(start: number, beats: number, beatSec: number) {
    for (let i = 0; i < beats; i++) this.click.triggerAttackRelease(i % 4 === 0 ? 1760 : 880, 0.03, start + i * beatSec)
  }

  /** Schedule one pass of the song starting at absolute context time `start`. */
  play(parts: Parts, grid: Grid, start: number, mute: Mute = {}) {
    const sd = stepSeconds(grid)
    if (!mute.drums) {
      for (const h of parts.drums) {
        const t = start + h.step * sd
        if (h.type === 'kick') this.kick.triggerAttackRelease('C1', 0.3, t)
        else if (h.type === 'snare') this.snare.triggerAttackRelease(0.15, t)
        else this.hat.triggerAttackRelease(300, 0.05, t, 0.6)
      }
    }
    if (!mute.bass) {
      for (const n of parts.bass) this.bass.triggerAttackRelease(midiToFreq(n.midi), n.length * sd * 0.95, start + n.step * sd)
    }
    if (!mute.melody) {
      for (const n of parts.melody) this.lead.triggerAttackRelease(midiToFreq(n.midi), n.length * sd * 0.95, start + n.step * sd)
    }
    if (!mute.chords) {
      for (const c of parts.chords) {
        // close voicing around middle C
        const notes = c.pcs.map((pc) => midiToFreq(pc + (pc < 5 ? 60 : 48)))
        this.pad.triggerAttackRelease(notes, STEPS_PER_BAR * sd * 0.98, start + c.bar * STEPS_PER_BAR * sd)
      }
    }
  }

  dispose() {
    for (const n of this.nodes) n.dispose()
    this.nodes = []
  }
}

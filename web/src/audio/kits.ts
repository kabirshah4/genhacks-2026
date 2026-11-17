// Instruments for the newer genres (house, drill, afrobeats, R&B).
// Kept apart from band.ts so the Band only needs one branch per part.
// Sounds are either the existing CC0 samples (public/samples, see CREDITS.md) or Tone.js synths.

import * as Tone from 'tone'
import { midiToFreq } from '../engine/dsp.ts'
import type { StyleId } from '../engine/styles.ts'
import type { DrumType } from '../engine/types.ts'

export type ExtraStyle = 'house' | 'drill' | 'afrobeats' | 'rnb'
export const isExtra = (s: StyleId): s is ExtraStyle => s === 'house' || s === 'drill' || s === 'afrobeats' || s === 'rnb'

/** Anything a drum hit can trigger. `note` is the C3-mapped sample pitch (carries the tape-speed shift). */
export type DrumVoice = { triggerAttack: (note: number, time: number, velocity?: number) => unknown }

export type PolyInstrument = {
  triggerAttackRelease: (notes: number | number[], dur: number, time: number, vel?: number) => unknown
}

type Keep = <T extends Tone.ToneAudioNode>(n: T) => T

export const SAMPLES = `${import.meta.env.BASE_URL}samples/`
export const PIANO_URLS: Record<string, string> = {}
for (let o = 2; o <= 6; o++) {
  PIANO_URLS[`A${o}`] = `A${o}.mp3`
  PIANO_URLS[`C#${o}`] = `Cs${o}.mp3`
  PIANO_URLS[`F${o}`] = `F${o}.mp3`
}

const C3 = midiToFreq(48)
const toFreqs = (n: number | number[]) => (Array.isArray(n) ? n.map(midiToFreq) : midiToFreq(n))

/** Tone's synths refuse two starts at the same instant; nudge ties forward a hair. */
function monoTimes() {
  let last = -1
  return (t: number) => (last = t <= last ? last + 0.001 : t)
}

// ---------------------------------------------------------------- drum voices

function sample(k: Keep, file: string, vol: number, out: Tone.ToneAudioNode): DrumVoice {
  const s = k(new Tone.Sampler({ urls: { C3: file }, baseUrl: `${SAMPLES}drums/` }).connect(out))
  s.volume.value = vol
  return s
}

/** Punchy electronic kick: a fast pitch drop on a sine. */
function synthKick(k: Keep, vol: number, out: Tone.ToneAudioNode, decay: number): DrumVoice {
  const s = k(new Tone.MembraneSynth({ pitchDecay: 0.045, octaves: 5, oscillator: { type: 'sine' }, envelope: { attack: 0.001, decay, sustain: 0, release: 0.05 } }).connect(out))
  s.volume.value = vol
  const at = monoTimes()
  return { triggerAttack: (note, t, v = 0.8) => s.triggerAttack(midiToFreq(29) * (note / C3), at(t), v) }
}

/** Hand clap: three quick bursts of band-passed noise. */
function clap(k: Keep, vol: number, out: Tone.ToneAudioNode): DrumVoice {
  const f = k(new Tone.Filter({ frequency: 1400, type: 'bandpass', Q: 1.1 }).connect(out))
  const s = k(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.05 } }).connect(f))
  s.volume.value = vol
  const at = monoTimes()
  return { triggerAttack: (_n, t, v = 0.8) => [0, 0.009, 0.018].forEach((d, i) => s.triggerAttack(at(t + d), v * (1 - i * 0.2))) }
}

/** Open and closed hats from filtered noise; loud hits (velocity > 0.7) ring open. */
function noiseHats(k: Keep, vol: number, out: Tone.ToneAudioNode): DrumVoice {
  const hp = k(new Tone.Filter({ frequency: 7500, type: 'highpass' }).connect(out))
  const closed = k(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.02 } }).connect(hp))
  const open = k(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.002, decay: 0.22, sustain: 0, release: 0.08 } }).connect(hp))
  closed.volume.value = vol
  open.volume.value = vol - 3
  const atC = monoTimes()
  const atO = monoTimes()
  return { triggerAttack: (_n, t, v = 0.8) => (v > 0.7 ? open.triggerAttack(atO(t), v) : closed.triggerAttack(atC(t), v)) }
}

function shaker(k: Keep, vol: number, out: Tone.ToneAudioNode): DrumVoice {
  const hp = k(new Tone.Filter({ frequency: 5200, type: 'highpass' }).connect(out))
  const s = k(new Tone.NoiseSynth({ noise: { type: 'pink' }, envelope: { attack: 0.006, decay: 0.05, sustain: 0, release: 0.03 } }).connect(hp))
  s.volume.value = vol
  const at = monoTimes()
  return { triggerAttack: (_n, t, v = 0.8) => s.triggerAttack(at(t), v) }
}

/** Woody conga hit: short membrane with a small pitch drop. Accents play a higher drum. */
function conga(k: Keep, vol: number, out: Tone.ToneAudioNode): DrumVoice {
  const s = k(new Tone.MembraneSynth({ pitchDecay: 0.012, octaves: 1.6, oscillator: { type: 'sine' }, envelope: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.05 } }).connect(out))
  s.volume.value = vol
  const at = monoTimes()
  return { triggerAttack: (note, t, v = 0.8) => s.triggerAttack(midiToFreq(v > 0.9 ? 64 : 59) * (note / C3), at(t), v) }
}

function snap(k: Keep, vol: number, out: Tone.ToneAudioNode): DrumVoice {
  const f = k(new Tone.Filter({ frequency: 2300, type: 'bandpass', Q: 2.2 }).connect(out))
  const s = k(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.07, sustain: 0, release: 0.03 } }).connect(f))
  s.volume.value = vol
  const at = monoTimes()
  return { triggerAttack: (_n, t, v = 0.8) => s.triggerAttack(at(t), v) }
}

/** `snareOut` also feeds the reverb, so claps and snaps get a little room. */
export function extraDrums(style: ExtraStyle, k: Keep, out: Tone.ToneAudioNode, snareOut: Tone.ToneAudioNode): Record<DrumType, DrumVoice> {
  switch (style) {
    case 'house':
      return { kick: synthKick(k, 0, out, 0.38), snare: clap(k, -4, snareOut), hat: noiseHats(k, -16, out) }
    case 'drill':
      // the trap kit's samples, played with drill patterns (and a sliding 808 instead of the sampled one)
      return { kick: sample(k, 'trap-kick.mp3', -5, out), snare: sample(k, 'trap-snare.mp3', -3, snareOut), hat: sample(k, 'trap-hat.mp3', -13, out) }
    case 'afrobeats':
      return { kick: sample(k, 'boombap-kick.mp3', -3, out), snare: conga(k, -6, out), hat: shaker(k, -16, out) }
    case 'rnb':
      return { kick: sample(k, 'lofi-kick.mp3', -2, out), snare: snap(k, -5, snareOut), hat: sample(k, 'lofi-hat.mp3', -14, out) }
  }
}

// ---------------------------------------------------------------- bass

export function extraBass(style: ExtraStyle, k: Keep, out: Tone.ToneAudioNode): Tone.MonoSynth {
  if (style === 'drill') {
    // 808 made from a sine: it glides between notes, which is the drill "slide"
    const grit = k(new Tone.Distortion(0.35).connect(k(new Tone.Filter(900, 'lowpass').connect(out))))
    const s = k(new Tone.MonoSynth({ portamento: 0.07, oscillator: { type: 'sine' }, filter: { type: 'lowpass', Q: 0 }, filterEnvelope: { baseFrequency: 2000, octaves: 0 }, envelope: { attack: 0.003, decay: 1.6, sustain: 0.55, release: 0.15 } }).connect(grit))
    s.volume.value = -7
    return s
  }
  const presets = {
    // short plucky saw on the off-beats
    house: { vol: -11, portamento: 0, oscillator: { type: 'sawtooth' }, filter: { Q: 4, type: 'lowpass' }, filterEnvelope: { attack: 0.002, decay: 0.12, sustain: 0.1, baseFrequency: 110, octaves: 3 }, envelope: { attack: 0.002, decay: 0.16, sustain: 0.3, release: 0.05 } },
    // bouncy rounded square
    afrobeats: { vol: -11, portamento: 0, oscillator: { type: 'square' }, filter: { Q: 1, type: 'lowpass' }, filterEnvelope: { attack: 0.004, decay: 0.15, sustain: 0.2, baseFrequency: 140, octaves: 2 }, envelope: { attack: 0.004, decay: 0.2, sustain: 0.4, release: 0.06 } },
    // warm, smooth, slightly gliding
    rnb: { vol: -9, portamento: 0.03, oscillator: { type: 'triangle' }, filter: { Q: 0.5, type: 'lowpass' }, filterEnvelope: { attack: 0.02, decay: 0.4, sustain: 0.6, baseFrequency: 180, octaves: 1.5 }, envelope: { attack: 0.01, decay: 0.4, sustain: 0.8, release: 0.2 } },
  } as const
  const { vol, ...opts } = presets[style]
  const s = k(new Tone.MonoSynth(opts).connect(out))
  s.volume.value = vol
  return s
}

// ---------------------------------------------------------------- keys (chords)

export function extraKeys(style: ExtraStyle, k: Keep, out: Tone.ToneAudioNode): PolyInstrument {
  if (style === 'house' || style === 'drill') {
    // the upright piano: bright stabs for house, dark and muffled for drill
    const to = style === 'drill' ? k(new Tone.Filter(1500, 'lowpass').connect(out)) : out
    const piano = k(new Tone.Sampler({ urls: PIANO_URLS, baseUrl: `${SAMPLES}piano/`, release: style === 'drill' ? 1.2 : 0.4 }).connect(to))
    piano.volume.value = style === 'drill' ? -8 : -5
    return { triggerAttackRelease: (n, d, t, v) => piano.triggerAttackRelease(toFreqs(n), d, t, v) }
  }
  if (style === 'afrobeats') {
    // marimba-ish: short wooden FM tone
    const m = k(new Tone.PolySynth(Tone.FMSynth, { harmonicity: 4, modulationIndex: 2, oscillator: { type: 'sine' }, envelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.3 }, modulationEnvelope: { attack: 0.001, decay: 0.08, sustain: 0, release: 0.1 } }).connect(out))
    m.volume.value = -13
    return { triggerAttackRelease: (n, d, t, v) => m.triggerAttackRelease(toFreqs(n), d, t, v) }
  }
  // R&B: electric-piano keys with a slow tremolo
  const trem = k(new Tone.Tremolo(3.5, 0.3).connect(out).start())
  const ep = k(new Tone.PolySynth(Tone.FMSynth, { harmonicity: 3, modulationIndex: 1.5, envelope: { attack: 0.005, decay: 1.8, sustain: 0.3, release: 1.2 }, modulationEnvelope: { attack: 0.002, decay: 0.6, sustain: 0.15, release: 0.6 } }).connect(trem))
  ep.volume.value = -17
  return { triggerAttackRelease: (n, d, t, v) => ep.triggerAttackRelease(toFreqs(n), d, t, v) }
}

// ---------------------------------------------------------------- lead (your hummed tune)

export function extraLead(style: ExtraStyle, k: Keep, out: Tone.ToneAudioNode): Tone.Synth | Tone.FMSynth {
  switch (style) {
    case 'house': {
      // bright, slightly detuned saw lead
      const f = k(new Tone.Filter(2800, 'lowpass').connect(out))
      const s = k(new Tone.Synth({ oscillator: { type: 'fatsawtooth', count: 2, spread: 18 }, envelope: { attack: 0.005, decay: 0.2, sustain: 0.5, release: 0.2 } }).connect(f))
      s.volume.value = -17
      return s
    }
    case 'drill': {
      // breathy flute-like line with vibrato
      const vib = k(new Tone.Vibrato({ frequency: 5, depth: 0.08 }).connect(out))
      const s = k(new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.06, decay: 0.2, sustain: 0.8, release: 0.4 } }).connect(vib))
      s.volume.value = -10
      return s
    }
    case 'afrobeats': {
      // plucked, guitar-ish
      const s = k(new Tone.FMSynth({ harmonicity: 2, modulationIndex: 4, envelope: { attack: 0.002, decay: 0.45, sustain: 0.15, release: 0.3 }, modulationEnvelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.2 } }).connect(out))
      s.volume.value = -12
      return s
    }
    case 'rnb': {
      // soft, voice-like sine with gentle vibrato
      const vib = k(new Tone.Vibrato({ frequency: 5.5, depth: 0.05 }).connect(out))
      const s = k(new Tone.Synth({ oscillator: { type: 'sine' }, envelope: { attack: 0.04, decay: 0.3, sustain: 0.8, release: 0.35 } }).connect(vib))
      s.volume.value = -8
      return s
    }
  }
}

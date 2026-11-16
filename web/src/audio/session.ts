// Owns the AudioContext, the mic, and the recording clock.
//
// Recording is sample-accurate against the same clock that schedules the click:
// an AudioWorklet stamps every mic block with its context frame index, so we can
// cut out exactly "bar 1 → last bar" regardless of browser/phone latency quirks.

import * as Tone from 'tone'

const WORKLET = `
class Rec extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) this.port.postMessage({ frame: currentFrame, data: ch.slice(0) })
    return true
  }
}
registerProcessor('ghost-rec', Rec)
`

export class AudioSession {
  ctx: AudioContext
  private node: AudioWorkletNode | null = null
  private chunks: Array<{ frame: number; data: Float32Array }> = []
  private capturing = false

  private constructor(ctx: AudioContext) {
    this.ctx = ctx
  }

  static async create(): Promise<AudioSession> {
    const ctx = new AudioContext({ latencyHint: 'interactive' })
    Tone.setContext(ctx)
    await Tone.start()
    return new AudioSession(ctx)
  }

  get sampleRate() {
    return this.ctx.sampleRate
  }

  get now() {
    return this.ctx.currentTime
  }

  /** Estimated round-trip latency: click leaves the speaker late, mic input arrives late. */
  get latencyEstimate() {
    const c = this.ctx as AudioContext & { outputLatency?: number }
    return (c.baseLatency || 0) + (c.outputLatency || 0) + 0.01
  }

  async enableMic(): Promise<void> {
    if (this.node) return
    const stream = await navigator.mediaDevices.getUserMedia({
      // Music, not a phone call: turn off voice processing that mangles pitch and drums.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
    await this.ctx.audioWorklet.addModule(url)
    const src = this.ctx.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(this.ctx, 'ghost-rec')
    node.port.onmessage = (e) => {
      if (this.capturing) this.chunks.push(e.data)
    }
    // Some browsers only run nodes that reach the destination; route through silence.
    const mute = this.ctx.createGain()
    mute.gain.value = 0
    src.connect(node).connect(mute).connect(this.ctx.destination)
    this.node = node
  }

  /** Capture mic audio covering context time [from, to]. Resolves after `to` has passed. */
  async capture(from: number, to: number, onLevel?: (rms: number) => void): Promise<Float32Array> {
    this.chunks = []
    this.capturing = true
    const sr = this.sampleRate
    const levelTimer = onLevel
      ? setInterval(() => {
          const last = this.chunks[this.chunks.length - 1]
          if (!last) return
          let s = 0
          for (const v of last.data) s += v * v
          onLevel(Math.sqrt(s / last.data.length))
        }, 50)
      : null
    await waitUntil(this.ctx, to + 0.15)
    this.capturing = false
    if (levelTimer) clearInterval(levelTimer)

    const startFrame = Math.round(from * sr)
    const out = new Float32Array(Math.round((to - from) * sr))
    for (const { frame, data } of this.chunks) {
      for (let i = 0; i < data.length; i++) {
        const idx = frame + i - startFrame
        if (idx >= 0 && idx < out.length) out[idx] = data[i]
      }
    }
    return out
  }

  async decodeFile(file: File): Promise<Float32Array> {
    const buf = await this.ctx.decodeAudioData(await file.arrayBuffer())
    // mixdown to mono and resample to the context rate is already done by decodeAudioData
    const out = new Float32Array(buf.length)
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const ch = buf.getChannelData(c)
      for (let i = 0; i < ch.length; i++) out[i] += ch[i] / buf.numberOfChannels
    }
    return out
  }
}

export function waitUntil(ctx: AudioContext, t: number): Promise<void> {
  return new Promise((resolve) => {
    const tick = () => (ctx.currentTime >= t ? resolve() : setTimeout(tick, 20))
    tick()
  })
}
